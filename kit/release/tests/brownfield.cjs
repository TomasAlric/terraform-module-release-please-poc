// Real Git repositories and Release Please, with a read-only GitHub API fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = process.env.KIT_ROOT || path.resolve(__dirname, '../..');
const { Context } = require(root + '/release/context.cjs');
const { resolveStableBaseline } = require(root + '/release/baseline.cjs');
const { buildRequest, candidateRef, forecast } = require(root + '/release/preview.cjs');
const { reconcile } = require(root + '/release/candidate.cjs');
const { prepareRefFromCI } = require(root + '/release/workflow.cjs');
const { render, upsert } = require(root + '/release/comment.cjs');
const { Snapshot, expectedTree } = require(root + '/release/engine.cjs');
const { Manifest } = require(root + '/release/node_modules/release-please');
const { parseStable } = require(root + '/release/inventory.cjs');

const repo = 'example-org/modules-ecs-cluster';
const version = '3.8.4';
const tag = 'cluster-v' + version;
const previous = 'cluster-v3.7.2';
const publisher = { id: 7221, login: 'module-publisher' };
const target = 'develop';
const branch = 'release-please--branches--' + target + '--components--cluster';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'terraform-release-brownfield-'));
const original = process.cwd();

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }).trim();
const write = (file, value) => fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');
const commit = msg => { git('add', '.'); git('commit', '-qm', msg); return git('rev-parse', 'HEAD'); };

async function main() {
  const work = path.join(dir, 'work');
  fs.mkdirSync(work);
  process.chdir(work);
  const remote = path.join(dir, 'remote.git');
  git('init', '--bare', remote);
  git('init', '-b', target);
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  git('remote', 'add', 'origin', remote);
  write('CHANGELOG.md', '# Changelog\n\n## 3.7.2\n\nNotas originais.\n');
  write('main.tf', '# legacy module\n');
  commit('Entrega anterior');
  git('tag', previous);
  git('tag', 'bare-archive');
  fs.appendFileSync('CHANGELOG.md', '\n## 3.8.4\n\nEntrega manual.\n');
  const stable = commit('Entrega manual');
  const stableTree = git('rev-parse', 'HEAD^{tree}');
  git('tag', '-a', tag, '-m', 'Reviewed baseline');
  git('push', 'origin', '--tags', target);
  const beforeTags = git('ls-remote', '--tags', 'origin');
  const oldChangelog = git('show', tag + ':CHANGELOG.md');
  const release = { id: 42, tag_name: tag, draft: false, prerelease: false, target_commitish: target };
  const config = {
    schema: 1, branch: target, package_path: '.', changelog_path: 'CHANGELOG.md',
    github: { server: 'https://github.example.invalid', api: 'https://github.example.invalid/api/v3',
      graphql: 'https://github.example.invalid/api/graphql', repository: repo },
    publisher, environment: 'release', mode: 'active', kit: { source: 'protected-base' },
    tag: { component: 'cluster', include_v: true, separator: '-' },
    policy_version: 4,
    ci: { workflow_id: 77, path: '.github/workflows/check.yml', integration_id: 90, check: 'Module certification',
      prepare_job: 'Preview', artifact_prefix: 'release-report', comment_author_id: 53 },
    certification: { adapter: 'ecs', terraform_version: '1.6.6', suite_revision: 'fixture-2', policy_paths: [],
      allow_retention: false, matrix: [{id: 'cluster', job: 'Cluster', parameters: {provisions: true},
        required: ['contracts','fresh_installation','upgrade','plan_policy','critical_preservation','idempotency','runtime']}] },
  };
  const ctx = new Context(config, { ...process.env, GITHUB_ACTIONS: "false", GH_TOKEN: "" });
  const prs = [], comments = [];
  let published = release;
  let latest = previous;
  ctx.repoApi = (endpoint, options = {}) => {
    if (endpoint === 'git/ref/tags/' + tag) return { object: { sha: git('rev-parse', tag), type: 'tag' } };
    if (endpoint === 'releases/tags/' + tag) return published;
    if (endpoint === 'releases/latest') return latest ? { tag_name: latest } : null;
    if (endpoint.startsWith('pulls?')) return prs;
    if (endpoint === 'pulls' && options.method === 'POST') {
      prs.push({ ...options.data, number: 9, user: publisher, labels: [] }); return prs[0];
    }
    if (endpoint === 'pulls/9' && options.method === 'PATCH') { Object.assign(prs[0], options.data); return prs[0]; }
    if (endpoint === 'issues/9/labels') { prs[0].labels.push({ name: options.data.labels[0] }); return []; }
    if (/^issues\/\d+\/comments\?/.test(endpoint)) return [comments.filter(c => c.issue === Number(endpoint.split('/')[1]))];
    if (/^issues\/\d+\/comments$/.test(endpoint)) {
      comments.push({ issue: Number(endpoint.split('/')[1]), id: comments.length + 1, user: { id: 53 }, body: options.data.body });
      return;
    }
    if (endpoint.startsWith('issues/comments/')) {
      Object.assign(comments.find(item => item.id === Number(endpoint.split('/').at(-1))), options.data);
      return;
    }
    throw Error('Unexpected fixture API ' + endpoint);
  };
  fs.mkdirSync('.release');
  fs.mkdirSync('.github/workflows', { recursive: true });
  write('.github/workflows/check.yml', '# fixture workflow\n');
  write('.release/installation.json', config);
  write('.release-please-manifest.json', { '.': version });
  write('release-please-config.json', { packages: { '.': { 'release-type': 'terraform-module', component: 'cluster',
    'include-component-in-tag': true, 'include-v-in-tag': true,
    'changelog-sections': [{ type: 'feat', section: 'Added' }, { type: 'fix', section: 'Fixed' }] } } });
  const anchorFile = '.release/brownfield.json';
  const anchor = { schema: 1, repository: repo, kind: 'github-release', version, tag, commit: stable,
    tree: stableTree, release_id: release.id, latest };
  write(anchorFile, anchor);
  const required = ['.release/installation.json', '.github/workflows/check.yml', 'release-please-config.json', anchorFile];
  const policy = () => write('.release/ci-policy.json', { schema: 1, policy_version: 4, suite_revision: 'fixture-2',
    blobs: Object.fromEntries(required.map(file => [file, git('hash-object', file)])) });
  policy();
  const base = commit('ci: adopt automation');
  git('push', 'origin', target);
  const stableRef = resolveStableBaseline(ctx, base);
  assert.equal(stableRef.version, version);
  assert.equal(stableRef.release_id, release.id);
  assert.equal(parseStable(tag).version, version);
  assert.equal(parseStable('3.8.4').include_v, false);
  assert.equal(parseStable(tag + '-rc.pr1.xyz'), null);
  for (const [message, expected, increment] of [
    ['fix: repair contract', '3.8.5', 'PATCH'], ['feat: add output', '3.9.0', 'MINOR'],
    ['feat!: remove output', '4.0.0', 'MAJOR'], ['docs: document module', null, 'NONE'],
  ]) {
    const pr = {number: 2, title: message, body: '', head: {ref: 'feature', sha: base}};
    const result = await forecast(ctx, base, stableRef, pr);
    assert.deepEqual([result.view.combined.version, result.view.individual.increment], [expected, increment]);
  }

  const openPr = (number, sha, title) => ({ number, state: 'open', title, body: '', user: publisher,
    head: { sha, ref: 'feature-' + number, repo: { full_name: repo } }, base: {ref: target, repo: {full_name: repo}} });
  git('switch', '-c', 'feature-8');
  write('guide.md', '# consumer guide\n');
  const head = commit('docs: document outputs');
  const sameTree = git('rev-parse', 'HEAD^{tree}');
  const firstMerge = git('commit-tree', sameTree, '-p', base, '-p', head, '-m', 'Synthetic');
  const first = await buildRequest(ctx, openPr(8, head, 'docs: document outputs'), base, firstMerge);
  assert.equal(first.forecast.individual.increment, 'NONE');
  upsert(ctx, {number: 8}, render(ctx, first, 'APROVADA'));

  // Exercise the new receiver against real synthetic parents and a disposable remote.
  git('push', 'origin', head + ':refs/heads/feature-8', firstMerge + ':refs/pull/8/merge');
  git('switch', target);
  const repoId = 35;
  const candidatePr = { ...openPr(8, head, 'docs: document outputs'), id: 80, draft: false };
  candidatePr.base.sha = base;
  candidatePr.base.repo.id = repoId;
  candidatePr.head.repo.id = repoId;
  const candidateRun = { id: 60, run_attempt: 1, status: 'in_progress', event: 'pull_request',
    workflow_id: config.ci.workflow_id, path: config.ci.path, head_sha: head, head_branch: candidatePr.head.ref,
    repository: { id: repoId }, head_repository: { id: repoId }, pull_requests: [candidatePr] };
  const intakeEvent = { action: 'in_progress', repository: { id: repoId }, workflow_run: candidateRun };
  const writer = Object.assign(Object.create(ctx), { env: { ...ctx.env, GITHUB_ACTIONS: 'true',
    GITHUB_REPOSITORY_ID: String(repoId), GITHUB_EVENT_NAME: 'workflow_run', GITHUB_REF: ctx.branchRef, TRUSTED_BASE: base } });
  const ref = 'refs/tags/' + first.candidate.ref;
  let writes = 0, reads = 0, changeMetadata = true;
  writer.repoApi = (endpoint, options = {}) => {
    if (endpoint === 'actions/runs/' + candidateRun.id) return candidateRun;
    if (endpoint.startsWith('actions/workflows/')) return { workflow_runs: [candidateRun] };
    if (endpoint === 'pulls/8') {
      reads++;
      return { ...candidatePr, body: changeMetadata && reads > 1 ? 'edited during revalidation' : '' };
    }
    if (endpoint === 'git/refs') {
      writes++;
      assert.equal(options.method, 'POST');
      assert.deepEqual(options.data, { ref, sha: head });
      git('push', 'origin', head + ':' + ref);
      return;
    }
    return ctx.repoApi(endpoint, options);
  };
  await assert.rejects(() => prepareRefFromCI(writer, intakeEvent, base), /snapshot changed/);
  assert.equal(writes, 0);
  changeMetadata = false;
  await prepareRefFromCI(writer, intakeEvent, base);
  assert.equal(writes, 1);
  assert.equal(git('ls-remote', '--refs', 'origin', ref).split(/\s+/)[0], head);
  await prepareRefFromCI(writer, intakeEvent, base);
  assert.equal(writes, 1, 'existing candidate is not rewritten');
  git('push', 'origin', ':' + ref);
  console.log('PASS: protected intake rejects metadata drift and materializes the exact Git candidate without a release');

  write('output.tf', '# improvement\n');
  const advanced = commit('feat: add output');
  git('push', 'origin', target);
  const secondMerge = git('commit-tree', git('rev-parse', 'HEAD^{tree}'), '-p', advanced, '-p', head, '-m', 'Synthetic');
  const second = await buildRequest(ctx, openPr(8, head, 'docs: document outputs'), advanced, secondMerge);
  assert.equal(second.forecast.accumulated.increment, 'MINOR');
  assert.equal(second.forecast.individual.increment, 'NONE');
  assert.equal(second.forecast.combined.version, '3.9.0');
  assert.notEqual(first.candidate.ref, second.candidate.ref);
  assert.notEqual(candidateRef(null, 8, head, base, firstMerge), candidateRef(null, 8, head, advanced, secondMerge));
  const fixed = await buildRequest(ctx, openPr(7, head, 'fix: correct output'), advanced, secondMerge);
  assert.equal(fixed.forecast.individual.increment, 'PATCH');
  assert.equal(fixed.forecast.combined.increment, 'MINOR');
  upsert(ctx, {number: 7}, render(ctx, fixed, 'INVALIDADA'));
  upsert(ctx, {number: 8}, render(ctx, second, 'INVALIDADA', 'Nova base.'));
  assert.equal(comments.length, 2);
  assert.match(comments[0].body, /Acumulado.*MINOR[\s\S]*INVALIDADA/);
  const changed = await buildRequest(ctx, {...openPr(8, head, 'docs: document outputs'), body: 'Updated body'}, advanced, secondMerge);
  assert.notEqual(changed.metadata_digest, second.metadata_digest);

  const pending = (await forecast(ctx, advanced, stableRef)).pending;
  assert.match(pending.changes.get('CHANGELOG.md').content, /Notas originais\.[\s\S]*Entrega manual\./);
  await reconcile(ctx, advanced);
  assert.equal(prs.length, 1);
  assert.equal(prs[0].title, pending.proposal.title.toString());
  const remoteHead = git('ls-remote', 'origin', 'refs/heads/' + branch).split(/\s+/)[0];
  assert.equal(git('rev-parse', remoteHead + '^{tree}'), expectedTree(ctx, advanced, pending.changes));
  await reconcile(ctx, advanced);
  assert.equal(prs.length, 1);
  assert.equal(git('ls-remote', 'origin', 'refs/heads/' + branch).split(/\s+/)[0], remoteHead);
  const releasePr = { ...openPr(9, remoteHead, prs[0].title), body: prs[0].body,
    head: { sha: remoteHead, ref: branch, repo: { full_name: repo } } };
  const testedRelease = git('commit-tree', git('rev-parse', remoteHead + '^{tree}'), '-p', advanced, '-p', remoteHead, '-m', 'Synthetic');
  const releaseRequest = await buildRequest(ctx, releasePr, advanced, testedRelease);
  assert.equal(releaseRequest.forecast.combined.tag, 'cluster-v3.9.0');
  const scm = new Snapshot(ctx, advanced, stableRef, []);
  scm.pullRequestIterator = async function* () {
    yield { sha: remoteHead, number: 9, title: releasePr.title, body: releasePr.body,
      headBranchName: branch, baseBranchName: target, labels: ['autorelease: pending'], files: [] };
  };
  const [builtRelease] = await (await Manifest.fromManifest(scm, target)).buildReleases();
  assert.equal(builtRelease.tag.toString(), releaseRequest.forecast.combined.tag);
  assert.ok(pending.changes.get('CHANGELOG.md').content.includes(builtRelease.notes.trim()));
  await assert.rejects(() => buildRequest(ctx, {...releasePr, body: releasePr.body + '\nupdated'}, advanced, testedRelease), /differs/);
  await assert.rejects(() => buildRequest(ctx, releasePr, advanced, secondMerge), /differs/);

  latest = tag;
  assert.throws(() => resolveStableBaseline(ctx, advanced), /GitHub Latest differs/);
  assert.equal(resolveStableBaseline(ctx, advanced, { historical: true }).version, version);
  latest = previous;
  published = null;
  assert.throws(() => resolveStableBaseline(ctx, advanced), /reviewed adoption inventory/);
  write(anchorFile, { ...anchor, kind: 'tag-only', release_id: null });
  policy();
  const tagOnly = commit('ci: review the tag-only baseline');
  assert.equal(resolveStableBaseline(ctx, tagOnly).kind, 'tag-only');
  assert.equal(git('ls-remote', '--tags', 'origin'), beforeTags);
  assert.equal(git('show', tag + ':CHANGELOG.md'), oldChangelog);
  assert.throws(() => ctx.assertPolicy(tagOnly, ctx.protectedPolicy(advanced)), /Unreviewed CI policy/);
  console.log('PASS: brownfield history, alternate repository and tag format, version cases, concurrent comments, policy and reconciliation parity');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  process.chdir(original);
  fs.rmSync(dir, {recursive: true, force: true});
});
