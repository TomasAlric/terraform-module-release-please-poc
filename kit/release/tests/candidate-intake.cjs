const assert = require('node:assert/strict');
const { test } = require('node:test');
const { join } = require('node:path');
const kit = process.env.KIT_ROOT || join(__dirname, '../..');
const { readCandidateIntake } = require(join(kit, 'release/candidate-intake.cjs'));
const { createCandidateRef } = require(join(kit, 'release/rc.cjs'));
const { candidateRef } = require(join(kit, 'release/preview.cjs'));

const repo = 'example/module', repositoryId = 24, prNumber = 4, workflow = 91, ciRun = 501;
const base = 'a'.repeat(40), head = 'b'.repeat(40), tested = 'c'.repeat(40), tree = 'd'.repeat(40);
const workflowPath = '.github/workflows/ci.yml', feature = 'change';
const repoData = { full_name: repo, id: repositoryId };
const baseData = { ref: 'main', sha: base, repo: repoData }, headData = { ref: feature, sha: head, repo: repoData };

function fixture(attempt = 1) {
  const pr = { id: 88, number: prNumber, state: 'open', draft: false, title: 'chore: improve candidate checks',
    body: 'Initial proposal', base: structuredClone(baseData), head: structuredClone(headData) };
  const eventRun = { id: ciRun, run_attempt: attempt, workflow_id: workflow, event: 'pull_request',
    head_sha: head, head_branch: feature };
  const run = { ...eventRun, status: 'in_progress', repository: repoData, head_repository: repoData, path: workflowPath,
    pull_requests: [{ id: pr.id, number: pr.number, base: structuredClone(pr.base), head: structuredClone(pr.head) }] };
  const state = { latest: { id: ciRun, run_attempt: attempt } };
  const ctx = {
    repository: repo, branchRef: 'refs/heads/main', branch: 'main',
    config: { ci: { workflow_id: workflow, path: workflowPath } },
    env: { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_run', GITHUB_REF: 'refs/heads/main',
      GITHUB_REPOSITORY_ID: String(repositoryId), TRUSTED_BASE: base },
    git(...args) {
      assert.deepEqual(args, ['rev-parse', 'HEAD']);
      return base;
    },
    repoApi(path, opts) {
      assert.equal(opts?.method, undefined, 'intake must use reads');
      if (path === 'actions/runs/' + ciRun) return run;
      if (path === 'actions/workflows/' + workflow + '/runs?head_sha=' + head + '&event=pull_request&per_page=1') {
        return { workflow_runs: [state.latest] };
      }
      if (path === 'pulls/' + prNumber) return pr;
      throw Error('unexpected fixture API ' + path);
    },
  };
  return { ctx, event: { action: 'in_progress', repository: { id: repositoryId }, workflow_run: eventRun }, run, pr, state };
}

test('binds exact same-repo PR and reads a fresh metadata digest on two active attempts', () => {
  for (const attempt of [1, 2]) {
    const f = fixture(attempt);
    const first = readCandidateIntake(f.ctx, f.event, base);
    assert.equal(first.pr.number, prNumber);
    assert.equal(first.run.run_attempt, attempt);
    f.pr.body = 'Updated proposal';
    assert.notEqual(readCandidateIntake(f.ctx, f.event, base).metadataDigest, first.metadataDigest);
  }
});

test('rejects untrusted trigger, repository, attempt, or association before any write', () => {
  for (const [label, mutate, reason] of [
    ['wrong receiver branch', f => { f.ctx.env.GITHUB_REF = 'refs/heads/feature'; }, /protected workflow/],
    ['closed workflow event', f => { f.event.action = 'completed'; }, /protected workflow/],
    ['different workflow', f => { f.event.workflow_run.workflow_id++; }, /Unexpected candidate intake event/],
    ['wrong API path', f => { f.run.path = '.github/workflows/other.yml'; }, /workflow, repository/],
    ['fork', f => { f.run.head_repository = { ...repoData, id: 92 }; }, /workflow, repository/],
    ['old attempt', f => { f.run.run_attempt++; }, /workflow, repository/],
    ['run already finished', f => { f.run.status = 'completed'; }, /workflow, repository/],
    ['superseded run', f => { f.state.latest.id++; }, /superseded/],
    ['no PR', f => { f.run.pull_requests = []; }, /one associated PR/],
    ['ambiguous PR', f => { f.run.pull_requests.push(f.run.pull_requests[0]); }, /one associated PR/],
    ['stale association', f => { f.run.pull_requests[0].base.sha = tree; }, /association differs/],
    ['new head', f => { f.pr.head.sha = tree; }, /no longer current/],
    ['new base', f => { f.pr.base.sha = tree; }, /no longer current/],
    ['retargeted', f => { f.pr.base.ref = 'release'; }, /no longer current/],
    ['draft', f => { f.pr.draft = true; }, /no longer current/],
    ['closed', f => { f.pr.state = 'closed'; }, /no longer current/],
  ]) {
    const f = fixture();
    mutate(f);
    assert.throws(() => readCandidateIntake(f.ctx, f.event, base), reason, label);
  }
});

test('the immutable candidate transport validates the tree and never calls the Release API', () => {
  const refs = new Map();
  const ctx = {
    repository: repo, config: { mode: 'active' },
    git(...args) {
      if (args[0] === 'rev-parse') {
        assert.deepEqual(args, ['rev-parse', head + '^{tree}']);
        return tree;
      }
      assert.deepEqual(args.slice(0, 3), ['ls-remote', '--refs', 'origin']);
      const found = refs.get(args[3]);
      return found ? found + '\t' + args[3] : '';
    },
    repoApi(endpoint, opts) {
      assert.equal(endpoint, 'git/refs');
      assert.equal(opts.method, 'POST');
      assert.ok(!refs.has(opts.data.ref), 'an existing ref must never be overwritten');
      refs.set(opts.data.ref, opts.data.sha);
    },
  };
  for (const release of [null, 'v1.2.0']) {
    const ref = candidateRef(release, prNumber, head, base, tested);
    const request = { repository: repo, pr_number: prNumber, head, base, tested, tree,
      forecast: { combined: { tag: release } }, candidate: { ref, commit: head, tree, prerelease: Boolean(release) } };
    assert.equal(createCandidateRef(ctx, request), ref);
    assert.equal(createCandidateRef(ctx, request), ref, 'replay is idempotent');
    assert.equal(refs.get('refs/tags/' + ref), head);
    assert.throws(() => createCandidateRef(ctx, { ...request, tree: tested }), /Invalid immutable candidate/);
    refs.set('refs/tags/' + ref, tested);
    assert.throws(() => createCandidateRef(ctx, request), /points to another commit/);
    assert.equal(refs.get('refs/tags/' + ref), tested);
  }
  assert.equal(refs.size, 2);
});
