const assert = require('node:assert/strict');
const { test } = require('node:test');
const { join } = require('node:path');
const { sha256 } = require(join(process.env.KIT_ROOT, 'release/context.cjs'));
const { inspectPublication, CertificationEvidenceError, PublicationDivergenceError } =
  require(join(process.env.KIT_ROOT, 'release/publication-state.cjs'));

const tip = 'a'.repeat(40), base = 'b'.repeat(40), head = 'c'.repeat(40), tree = 'd'.repeat(40), object = 'e'.repeat(40);
const repository = 'fixture/module';
const sameRepo = { full_name: repository };
const releaseBranch = 'release-please--branches--main';
const prior = { id: 10, tag_name: 'v1.0.0', draft: false, prerelease: false };

function fixture() {
  const proof = { repository, publisher_id: 1, tag: 'v1.1.0', version: '1.1.0', base, merge_commit: tip,
    certified_tree: tree, candidate_head: head, pull_request: 2, result: 'success', policy_version: 4,
    certified_at: '2026-01-01T00:00:00Z',
    stable: { tag: prior.tag_name, release_id: prior.id } };
  const proposal = { proof, name: 'v1.1.0', notes: 'Fixture notes' };
  const pr = { number: 2, merged: true, state: 'closed', merge_commit_sha: tip,
    base: { ref: 'main', repo: sameRepo }, head: { ref: releaseBranch, sha: head, repo: sameRepo },
    user: { id: 1 }, merged_by: { id: 2 } };
  const state = { associated: [pr], resolved: tip, parent: base, ref: null, release: null, latest: prior,
    gitRef: '', canonicalObject: object, certificate: Buffer.from(JSON.stringify(proof)),
    annotation: { tag: proof.tag, object: { type: 'commit', sha: tip },
      message: 'proposal-sha256 ' + sha256(JSON.stringify(proposal)) } };
  const ctx = {
    repository, releaseBranch, branch: 'main', config: { package_path: '.', publisher: { id: 1 }, merge_actor_ids: [2] },
    jsonAt() { return { '.': '1.1.0' }; },
    tag(version) { return 'v' + version; },
    repoApi(path, opts) {
      assert.equal(opts?.method, undefined, 'observer must only read');
      if (path.startsWith('commits/')) return [state.associated];
      if (path === 'pulls/2') return pr;
      if (path === 'git/ref/tags/v1.1.0') return state.ref;
      if (path === 'git/tags/' + object) return state.annotation;
      if (path === 'releases/tags/v1.1.0') return state.release;
      if (path === 'releases/latest') return state.latest;
      if (path === 'releases/assets/30') return state.certificate;
      throw Error('unexpected request: ' + path);
    },
    gitRaw(args, opts) {
      assert.deepEqual(args, ['hash-object', '-t', 'tag', '--stdin']);
      assert.match(opts.input, /tagger Terraform Release .* 1767225600 \+0000/);
      return state.canonicalObject;
    },
    git(...args) {
      const [command, arg] = args;
      if (command === 'ls-tree' || command === 'fetch') return '';
      if (command === 'ls-remote') return state.gitRef;
      if (command === 'show') return state.parent;
      if (command === 'rev-list') return [tip, state.resolved, base].join('\n');
      assert.equal(command, 'rev-parse');
      if (arg === 'FETCH_HEAD') return object;
      if (arg === 'FETCH_HEAD^{commit}') return state.resolved;
      return tree;
    },
  };
  const authorize = selected => {
    assert.deepEqual(selected, { pr, base, merge: tip, tree, tag: 'v1.1.0' });
    return proposal;
  };
  function tagged() {
    state.ref = { object: { type: 'tag', sha: object } };
    state.gitRef = object;
  }
  function released(assets) {
    state.release = { id: 20, tag_name: proof.tag, target_commitish: tip, author: { id: 1 },
      name: proposal.name, body: proposal.notes, draft: false, prerelease: false, assets };
    state.latest = state.release;
  }
  return { ctx, state, pr, authorize, tagged, released, proposal };
}

test('matched protected squash is certified and waiting, with no simulated write', async () => {
  const f = fixture();
  assert.deepEqual(await inspectPublication(f.ctx, tip, f.authorize),
    { state: 'awaiting-publication', tag: 'v1.1.0', proposal: f.proposal });
});

test('ordinary commits, untrusted merge actors and missing or mismatched evidence never become ready', async () => {
  const f = fixture();
  f.state.associated = [{ ...f.pr, head: { ...f.pr.head, ref: 'feature' } }];
  const forbidden = () => assert.fail('ordinary features cannot request authorization');
  assert.equal((await inspectPublication(f.ctx, tip, forbidden)).state, 'missing-tag');
  f.state.associated = [f.pr];
  f.pr.merged_by = { id: 4 };
  assert.equal((await inspectPublication(f.ctx, tip, forbidden)).state, 'missing-tag');
  f.pr.merged_by = { id: 2 };
  assert.equal((await inspectPublication(f.ctx, tip, () => { throw new CertificationEvidenceError(); })).state, 'invalid-evidence');
  assert.equal((await inspectPublication(f.ctx, tip, () => { throw new PublicationDivergenceError(); })).state, 'divergent');
  assert.equal((await inspectPublication(f.ctx, tip, () => ({ ...f.proposal, proof: { ...f.proposal.proof, certified_tree: head } }))).state,
    'divergent');
  f.state.parent = base + ' ' + head;
  assert.equal((await inspectPublication(f.ctx, tip, forbidden)).state, 'divergent');
});

test('only matching partial publication can be recovered; inconsistent or invalid published objects stay blocked', async () => {
  const f = fixture();
  f.released([]);
  assert.equal((await inspectPublication(f.ctx, tip, f.authorize)).state, 'divergent', 'release without tag');
  f.state.latest = prior;
  f.state.release = null;
  f.tagged();
  assert.equal((await inspectPublication(f.ctx, tip, f.authorize)).state, 'recovery-required', 'tag only');
  f.state.canonicalObject = 'f'.repeat(40);
  assert.equal((await inspectPublication(f.ctx, tip, f.authorize)).state, 'divergent', 'different tagged object');
  f.state.canonicalObject = object;
  f.released([]);
  assert.equal((await inspectPublication(f.ctx, tip, f.authorize)).state, 'recovery-required', 'missing certificate');
  f.state.release.body = 'wrong notes';
  assert.equal((await inspectPublication(f.ctx, tip, f.authorize)).state, 'divergent');
  f.state.release.body = f.proposal.notes;
  f.state.resolved = base;
  assert.equal((await inspectPublication(f.ctx, tip, f.authorize)).state, 'divergent');
  f.state.resolved = tip;
  f.released([{ id: 30, name: 'certification.json' }]);
  const forbidAuthorization = () => assert.fail('published baseline does not need live evidence');
  assert.equal((await inspectPublication(f.ctx, tip, forbidAuthorization)).state, 'published');
  f.state.latest = prior;
  assert.equal((await inspectPublication(f.ctx, tip, forbidAuthorization)).state, 'divergent', 'Latest drift');
  f.state.latest = f.state.release;
  f.state.certificate = Buffer.from('{}');
  assert.equal((await inspectPublication(f.ctx, tip, forbidAuthorization)).state, 'divergent');
  f.state.certificate = Buffer.from('malformed');
  assert.equal((await inspectPublication(f.ctx, tip, forbidAuthorization)).state, 'divergent');
});

test('an unconfirmed 404 and transport exceptions cannot be treated as a certified wait', async () => {
  const f = fixture();
  f.state.gitRef = object;
  assert.equal((await inspectPublication(f.ctx, tip, () => assert.fail('inconsistent ref'))).state, 'divergent');
  f.state.gitRef = '';
  await assert.rejects(() => inspectPublication(f.ctx, tip, () => { throw Error('mock HTTP 403'); }), /HTTP 403/);
  f.ctx.repoApi = () => { throw Error('mock HTTP 500'); };
  await assert.rejects(() => inspectPublication(f.ctx, tip, f.authorize), /HTTP 500/);
});
