const { writeFileSync, readFileSync, mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { GitHub } = require('release-please');
const {
  assertWriterContext, contextAt, metadata, MANIFEST, SHA, requireThat, sha256, command,
} = require('./context.cjs');
const { resolveStableBaseline, releaseAndAsset, certificate } = require('./baseline.cjs');
const { buildRequest, cliOutput, forecast, checkParents, sameRepoPr } = require('./preview.cjs');
const { Snapshot, expectedTree, logger } = require('./engine.cjs');
const { remoteCandidate } = require('./rc.cjs');
const { reconcile } = require('./candidate.cjs');
const { Manifest } = require('release-please');

function verifiedEvidence(ctx, pr, request, selection) {
  return JSON.parse(command('python3', [join(__dirname, 'verify.py')], {
    env: ctx.ghEnv(), input: JSON.stringify({ installation: ctx.config, pr, request, selection }),
  }));
}

function rules(ctx) {
  const list = ctx.repoApi('rules/branches/' + encodeURIComponent(ctx.branch));
  const { check, integration_id } = ctx.config.ci;
  requireThat(list.some(rule => rule.type === 'pull_request') &&
    list.some(rule => rule.type === 'required_status_checks' && rule.parameters.strict_required_status_checks_policy &&
      rule.parameters.required_status_checks.some(c => c.context === check && c.integration_id === integration_id)),
  'Target branch requires a protected PR and the exact strict Actions check');
}

function mergedReleasePr(ctx, pr) {
  return sameRepoPr(ctx, pr) && pr.merged && SHA.test(pr.merge_commit_sha) &&
    pr.head.ref === ctx.releaseBranch && pr.user.id === ctx.config.publisher.id &&
    (!ctx.config.merge_actor_ids || ctx.config.merge_actor_ids.includes(pr.merged_by?.id));
}

async function authorize(ctx, tip, selection) {
  const mode = ctx.config.mode;
  if (!['certify', 'active'].includes(mode)) return { enabled: false };
  requireThat(ctx.fetchBranch() === tip, 'Target branch advanced. Use the current target revision.');
  const prs = ctx.repoApi('pulls?state=closed&base=' + encodeURIComponent(ctx.branch) +
    '&head=' + encodeURIComponent(ctx.repository.split('/')[0] + ':' + ctx.releaseBranch) + '&per_page=100', { paginate: true });
  const pending = prs.flat().filter(pr => pr.merged_at && pr.labels.some(l => l.name === 'autorelease: pending'));
  requireThat(pending.length <= 1, 'Multiple merged Release PRs await publication');
  if (!pending.length) {
    resolveStableBaseline(ctx, tip);
    return { enabled: true };
  }
  requireThat(mode === 'active', 'A merged Release PR requires active publication mode');
  const pr = ctx.repoApi('pulls/' + pending[0].number);
  requireThat(mergedReleasePr(ctx, pr), 'Unexpected Release PR, publisher or integration decision');
  rules(ctx);
  const merge = pr.merge_commit_sha;
  const parents = ctx.git('show', '-s', '--format=%P', merge).split(' ');
  requireThat(parents.length === 1 && ctx.git('merge-base', merge, tip) === merge,
    'Stable publication requires the protected squash integration');
  const base = parents[0];
  const policy = ctx.protectedPolicy(base);
  ctx.assertPolicy(merge, policy);
  ctx.assertPolicy(tip, policy);
  // During recovery, Latest may already point at the new release whose asset is incomplete.
  const stable = resolveStableBaseline(ctx, base, { historical: true });
  const { pending: candidate } = await forecast(ctx, base, stable);
  const tree = ctx.git('rev-parse', merge + '^{tree}');
  requireThat(candidate && expectedTree(ctx, base, candidate.changes) === tree &&
    pr.title === candidate.proposal.title.toString() &&
    (pr.body || '').trim() === candidate.proposal.body.toString().trim(), 'Integration tree or Release PR metadata differs from the engine');
  const mergedManifest = ctx.jsonAt(merge, MANIFEST);
  requireThat(Object.keys(mergedManifest).length === 1 &&
    mergedManifest[ctx.config.package_path] === candidate.version &&
    ctx.jsonAt(tip, MANIFEST)[ctx.config.package_path] === candidate.version, 'Integration manifest differs from the proposal');

  const runs = ctx.repoApi('actions/workflows/' + ctx.config.ci.workflow_id +
    '/runs?head_sha=' + pr.head.sha + '&event=pull_request&per_page=1');
  const run = selection ? ctx.repoApi('actions/runs/' + selection[0] + '/attempts/' + selection[1]) : runs.workflow_runs[0];
  requireThat(run, 'No candidate CI run');
  // The tested SHA is in the digest-bound report. Recover it from the candidate ref
  // naming convention only after reading the trusted report (no PR artifact code runs).
  const certified = JSON.parse(command('python3', [join(__dirname, 'locate-evidence.py')], {
    env: ctx.ghEnv(), input: JSON.stringify({ installation: ctx.config, pr, selection: [run.id, run.run_attempt] }),
  }));
  const synthetic = certified.tested;
  requireThat(SHA.test(synthetic), 'Evidence has no tested commit');
  ctx.git('fetch', '--no-tags', '--quiet', 'origin', synthetic);
  requireThat(checkParents(ctx, synthetic, base, pr.head.sha) &&
    ctx.git('rev-parse', synthetic + '^{tree}') === tree, 'Published tree differs from the certified combined tree');
  const request = await buildRequest(ctx, pr, base, synthetic, stable);
  requireThat(remoteCandidate(ctx, request.candidate) === request.candidate.commit, 'Certified remote candidate diverged');
  // Reuse the verified report bytes and identities from the exact attempt above.
  const coordinates = { id: run.workflow_id, run_id: run.id, attempt: run.run_attempt };
  requireThat(require('node:util').isDeepStrictEqual(certified.request, { ...request, workflow: coordinates }),
    'Certification differs from the expected metadata, baseline, revisions or attempt');
  const { request: _verifiedRequest, tested: _verifiedTested, ...evidence } = certified;

  const scm = new Snapshot(ctx, base, stable, []);
  scm.pullRequestIterator = async function* () {
    yield { sha: merge, number: pr.number, title: pr.title, body: pr.body || '',
      headBranchName: pr.head.ref, baseBranchName: pr.base.ref, labels: pr.labels.map(l => l.name), files: [] };
  };
  const parsed = await Manifest.fromManifest(scm, ctx.branch, undefined, undefined, { logger });
  const releases = await parsed.buildReleases();
  requireThat(releases.length === 1 && releases[0].sha === merge && releases[0].tag.toString() === candidate.tag &&
    !releases[0].draft && !releases[0].prerelease, 'Release Please did not authorize one stable release');
  const release = releases[0];
  requireThat(release.notes.trim() && ctx.gitRaw(['show', merge + ':' + ctx.config.changelog_path]).includes(release.notes.trim()),
    'Release Please notes differ from the integrated changelog');
  const proposal = {
    proof: {
      repository: ctx.repository, version: candidate.version, tag: candidate.tag, previous_stable_version: stable.version,
      pull_request: pr.number, candidate_head: pr.head.sha, certified_tree: tree, merge_commit: merge,
      tested_merge: synthetic, base, result: 'success', policy_version: ctx.config.policy_version,
      metadata_digest: request.metadata_digest, publisher_id: ctx.config.publisher.id, revisions: request.revisions,
      release_candidate: request.candidate, stable, evidence_reuse: { reused: false }, ...evidence,
    },
    name: release.name || candidate.tag,
    notes: release.notes,
  };
  return { enabled: true, proposal };
}

async function publish(ctx, github, proposal) {
  const { proof, name, notes } = proposal;
  const tag = ctx.tag(proof.version);
  const ref = 'refs/tags/' + tag;
  requireThat(ctx.config.mode === 'active' && proof.repository === ctx.repository && proof.tag === tag &&
    proof.publisher_id === ctx.config.publisher.id && proof.policy_version === ctx.config.policy_version &&
    proof.result === 'success' && SHA.test(proof.merge_commit) &&
    ctx.git('rev-parse', proof.merge_commit + '^{tree}') === proof.certified_tree, 'Invalid authorized publication proposal');
  const pr = ctx.repoApi('pulls/' + proof.pull_request);
  requireThat(mergedReleasePr(ctx, pr) && pr.merge_commit_sha === proof.merge_commit && pr.head.sha === proof.candidate_head &&
    metadata(pr) === proof.metadata_digest, 'Release PR metadata or merge changed after authorization');
  const tip = ctx.fetchBranch();
  requireThat(ctx.git('merge-base', proof.merge_commit, tip) === proof.merge_commit &&
    ctx.jsonAt(tip, MANIFEST)[ctx.config.package_path] === proof.version, 'Authorized release no longer matches the target branch');
  requireThat(remoteCandidate(ctx, proof.release_candidate) === proof.release_candidate.commit, 'Candidate reference diverged after authorization');

  const digest = sha256(JSON.stringify({ proof, name, notes }));
  const timestamp = Date.parse(proof.certified_at) / 1000;
  requireThat(Number.isSafeInteger(timestamp), 'Invalid certification timestamp');
  const tagObject = ctx.gitRaw(['mktag'], { input:
    'object ' + proof.merge_commit + '\ntype commit\ntag ' + tag + '\n' +
    'tagger Terraform Release <release@users.noreply.github.com> ' + timestamp + ' +0000\n\nproposal-sha256 ' + digest + '\n',
  }).trim();
  const readRef = () => ctx.git('ls-remote', 'origin', ref, ref + '^{}');
  const correctRef = () => {
    const remote = readRef().split('\n');
    requireThat(remote.includes(tagObject + '\t' + ref) &&
      remote.includes(proof.merge_commit + '\t' + ref + '^{}'), 'Tag or authorization differs from the proposal');
  };
  const checkRelease = release => requireThat(release?.author?.id === ctx.config.publisher.id &&
    release.body === notes && !release.draft && !release.prerelease && release.tag_name === tag &&
    release.name === name && release.target_commitish === proof.merge_commit, 'Existing release differs from the proposal');

  let { release, asset } = releaseAndAsset(ctx, tag);
  const expected = Buffer.from(JSON.stringify(proof, null, 2) + '\n');
  if (release) {
    correctRef();
    checkRelease(release);
    if (asset) requireThat(certificate(ctx, asset).equals(expected), 'Existing certificate bytes differ');
  } else if (!readRef()) {
    try {
      ctx.git('push', 'origin', tagObject + ':' + ref);
    } catch (error) {
      if (!readRef()) throw error;
    }
  }
  correctRef();
  if (!release) {
    try {
      await github.createRelease({ name, tag: { toString: () => tag }, notes, sha: proof.merge_commit });
    } catch (error) {
      if (!releaseAndAsset(ctx, tag).release) throw error;
    }
    ({ release, asset } = releaseAndAsset(ctx, tag));
    checkRelease(release);
  }
  correctRef();
  const releaseId = release.id;
  requireThat(Number.isSafeInteger(releaseId), 'Invalid release ID');
  if (!asset) {
    const directory = mkdtempSync(join(tmpdir(), 'terraform-release-proof-'));
    try {
      const file = join(directory, 'certification.json');
      writeFileSync(file, expected);
      command('gh', ['release', 'upload', tag, file, '--repo', ctx.host + '/' + ctx.repository], { env: ctx.ghEnv() });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
  const result = releaseAndAsset(ctx, tag);
  checkRelease(result.release);
  requireThat(result.release.id === releaseId && (!asset || result.asset?.id === asset.id) &&
    certificate(ctx, result.asset).equals(expected), 'Release ID or certificate bytes diverged');
  correctRef();
  ctx.repoApi('issues/' + proof.pull_request + '/labels', { method: 'POST', data: { labels: ['autorelease: tagged'] } });
  ctx.repoApi('issues/' + proof.pull_request + '/labels/autorelease%3A%20pending', { method: 'DELETE', missing: true });
  console.log(result.release.html_url + ' · ' + digest);
}

async function main() {
  const ctx = contextAt();
  const [operation, file] = process.argv.slice(2);
  requireThat(ctx.env.GITHUB_REF === ctx.branchRef && ['push', 'workflow_dispatch'].includes(ctx.env.GITHUB_EVENT_NAME),
    'Publication requires a push or dispatch on the target branch');
  const tip = ctx.env.TRUSTED_BASE;
  if (operation === 'authorize') {
    const { RECOVERY_RUN_ID: id, RECOVERY_ATTEMPT: attempt } = ctx.env;
    requireThat((!id && !attempt) || /^\d+$/.test(id) && /^\d+$/.test(attempt) && Number(id) > 0 && Number(attempt) > 0,
      'Recovery requires both run ID and attempt');
    const { enabled, proposal } = await authorize(ctx, tip, id ? [Number(id), Number(attempt)] : null);
    const bytes = proposal ? JSON.stringify(proposal) : null;
    if (bytes) writeFileSync(file, bytes);
    cliOutput({ enabled, proposal_sha256: bytes ? sha256(bytes) : '' });
    return;
  }
  requireThat(operation === 'write', 'Unknown publication operation');
  assertWriterContext(ctx);
  if (ctx.env.PROPOSAL_SHA256) {
    const bytes = readFileSync(file);
    requireThat(sha256(bytes) === ctx.env.PROPOSAL_SHA256, 'Authorized proposal artifact digest differs');
    const [owner, repo] = ctx.repository.split('/');
    const github = await GitHub.create({ owner, repo, token: ctx.token, apiUrl: ctx.config.github.api,
      graphqlUrl: ctx.config.github.graphql });
    await publish(ctx, github, JSON.parse(bytes));
  }
  await reconcile(ctx, tip);
}

module.exports = { authorize, publish, verifiedEvidence };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
