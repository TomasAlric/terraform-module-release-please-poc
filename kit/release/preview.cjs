const { appendFileSync, writeFileSync } = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');
const { contextAt, metadata, requireThat, SHA } = require('./context.cjs');
const { resolveStableBaseline } = require('./baseline.cjs');
const { accumulatedCommits, buildCandidate, expectedTree, increment, breaking } = require('./engine.cjs');

function sameRepoPr(ctx, pr) {
  return Number.isSafeInteger(pr.number) && pr.number > 0 && pr.base?.ref === ctx.branch &&
    pr.base?.repo?.full_name === ctx.repository && pr.head?.repo?.full_name === ctx.repository &&
    SHA.test(pr.head.sha);
}

function describe(stable, candidate) {
  return { version: candidate?.version || null, tag: candidate?.tag || null,
    increment: increment(stable.version, candidate?.version) };
}

function candidateRef(tag, pr, head, base, tested) {
  const coordinates = head.slice(0, 12) + '.b' + base.slice(0, 12) + '.m' + tested.slice(0, 12);
  return tag ? tag + '-rc.pr' + pr + '.' + coordinates : 'candidate/pr-' + pr + '/' + coordinates;
}

async function forecast(ctx, base, stable, pr = null) {
  const history = accumulatedCommits(ctx, base, stable);
  const pending = await buildCandidate(ctx, base, stable, history);
  if (!pr) return { pending, history };
  const isReleasePr = pr.head.ref === ctx.releaseBranch;
  const commit = {
    sha: pr.head.sha,
    message: [pr.title.trim(), (pr.body || '').trim()].filter(Boolean).join('\n\n'),
    files: ctx.gitRaw(['diff', '--name-only', '-z', base + '...' + pr.head.sha]).split('\0').filter(Boolean),
  };
  const individual = isReleasePr ? null : await buildCandidate(ctx, base, stable, [commit]);
  const combined = isReleasePr ? pending : await buildCandidate(ctx, base, stable, [commit, ...history]);
  const prBreaking = isReleasePr ? [] : breaking([commit]);
  const branchBreaking = breaking(history);
  return {
    pending, history, individual, combined,
    view: {
      individual: describe(stable, individual),
      accumulated: describe(stable, pending),
      combined: describe(stable, combined),
      breaking: { individual: prBreaking, accumulated: branchBreaking },
      migration_doc_present: commit.files.some(f => f === 'README.md' || f.startsWith('docs/')) ||
        /migra(tion|ção)|BREAKING CHANGE/i.test(pr.body || ''),
    },
  };
}

function commitTree(ctx, tested) {
  return ctx.git('rev-parse', tested + '^{tree}');
}

function checkParents(ctx, tested, base, head) {
  return ctx.git('show', '-s', '--format=%P', tested) === base + ' ' + head;
}

async function fetchSynthetic(ctx, pr, base, exact, attempts = 5) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      ctx.git('fetch', '--no-tags', '--quiet', 'origin', exact || 'refs/pull/' + pr.number + '/merge');
      const sha = ctx.git('rev-parse', 'FETCH_HEAD^{commit}');
      if (checkParents(ctx, sha, base, pr.head.sha)) return sha;
    } catch {
      // GitHub regenerates the merge ref asynchronously.
    }
    if (exact || i + 1 === attempts) break;
    await delay(3000);
  }
  throw Error('GitHub has not produced a merge revision for the current base and head');
}

function strictHead(ctx, head, base) {
  return ctx.git('merge-base', base, head) === base;
}

async function buildRequest(ctx, pr, base, tested, stable = resolveStableBaseline(ctx, base)) {
  requireThat(sameRepoPr(ctx, pr), 'Unexpected pull request origin');
  const { view, combined } = await forecast(ctx, base, stable, pr);
  const isReleasePr = pr.head.ref === ctx.releaseBranch;
  const tree = tested ? commitTree(ctx, tested) : null;
  const headTree = commitTree(ctx, pr.head.sha);
  if (isReleasePr && tested) {
    requireThat(pr.user.id === ctx.config.publisher.id && combined && expectedTree(ctx, base, combined.changes) === tree &&
      pr.title === combined.proposal.title.toString() && (pr.body || '').trim() === combined.proposal.body.toString().trim(),
    'Release PR differs from the accumulated Release Please proposal');
  }
  const ref = tested ? candidateRef(combined?.tag, pr.number, pr.head.sha, base, tested) : null;
  const commit = tested && (tree === headTree ? pr.head.sha : tested);
  const policy = ctx.protectedPolicy(base);
  ctx.assertPolicy(base, policy);
  const sourcePath = ctx.config.package_path === '.' ? '' : '//' + ctx.config.package_path;
  return {
    schema: 1,
    repository: ctx.repository,
    repository_url: ctx.url,
    branch: ctx.branch,
    pr_number: pr.number,
    release_pr: isReleasePr,
    head: pr.head.sha,
    base,
    tested,
    tree,
    metadata_digest: metadata(pr),
    stable: { ...stable, source: 'git::' + ctx.url + '.git' + sourcePath + '?ref=' + stable.tag },
    candidate: { ref, commit, tree, prerelease: Boolean(combined),
      source: ref && ('git::' + ctx.url + '.git' + sourcePath + '?ref=' + ref) },
    forecast: view,
    revisions: { kit: ctx.config.kit.source === 'shared' ? ctx.config.kit.revision : base, policy: ctx.config.policy_version, policy_blob: policy.blob,
      suite: ctx.config.certification.suite_revision },
    terraform_version: ctx.config.certification.terraform_version,
    adapter: ctx.config.certification.adapter,
    matrix: ctx.config.certification.matrix,
    allow_retention: ctx.config.certification.allow_retention,
    workflow: {
      id: ctx.config.ci.workflow_id,
      run_id: Number(ctx.env.GITHUB_RUN_ID) || null,
      attempt: Number(ctx.env.GITHUB_RUN_ATTEMPT) || null,
    },
    evidence_reuse: { reused: false },
  };
}

function cliOutput(values) {
  if (!process.env.GITHUB_OUTPUT) return;
  for (const [key, value] of Object.entries(values)) {
    const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
    requireThat(!/[\r\n]/.test(text), 'Invalid multiline output');
    appendFileSync(process.env.GITHUB_OUTPUT, key + '=' + text + '\n');
  }
}

async function main() {
  const [prNumber, output, exact] = process.argv.slice(2);
  const ctx = contextAt();
  const base = ctx.fetchBranch();
  const pr = ctx.repoApi('pulls/' + Number(prNumber));
  requireThat(pr.state === 'open' && sameRepoPr(ctx, pr), 'Preview requires an open pull request in the module repository');
  requireThat(base === ctx.env.TRUSTED_BASE, 'Checkout does not match the target branch');
  const tested = await fetchSynthetic(ctx, pr, base, exact);
  const request = await buildRequest(ctx, pr, base, tested);
  const text = JSON.stringify(request, null, 2) + '\n';
  if (output) writeFileSync(output, text);
  else process.stdout.write(text);
}

module.exports = { sameRepoPr, candidateRef, forecast, buildRequest, fetchSynthetic, strictHead, checkParents, cliOutput };
if (require.main === module) main().catch(err => { console.error(err.message); process.exitCode = 1; });
