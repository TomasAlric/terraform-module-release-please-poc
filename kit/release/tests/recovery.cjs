// Publish the production proposal against a bare Git remote and an isolated API fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = process.env.KIT_ROOT || path.resolve(__dirname, '../..');
const { publish } = require(root + '/release/publication.cjs');
const { metadata } = require(root + '/release/context.cjs');

async function scenario(fault) {
  const original = process.cwd();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'terraform-release-recovery-'));
  fs.mkdirSync(path.join(dir, 'module'));
  process.chdir(path.join(dir, 'module'));
  try {
    const repository = 'example-org/modules-eks';
    const tag = '2.5.5';
    const publisher = 627;
    const remote = path.join(dir, 'remote.git');
    const releaseFile = path.join(dir, 'release.json');
    const assetFile = path.join(dir, 'cert.json');
    const bin = path.join(dir, 'gh');
    let error = fault;
    const gitRaw = (args, options) => execFileSync('git', args, {
      encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...options,
    });
    const git = (...args) => {
      if (error === 'before-tag' && args[0] === 'push' && args.at(-1).endsWith('refs/tags/' + tag)) throw Error('injected before tag push');
      return gitRaw(args).trim();
    };
    git('init', '--bare', remote);
    git('init', '-b', 'main');
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    git('remote', 'add', 'origin', remote);
    fs.writeFileSync('.release-please-manifest.json', JSON.stringify({'.': tag}));
    git('add', '.');
    git('commit', '-m', 'release integration');
    const sha = git('rev-parse', 'HEAD');
    const tree = git('rev-parse', 'HEAD^{tree}');
    git('push', 'origin', 'main', 'HEAD:refs/tags/' + tag + '-rc.pr1.fixture');
    const merged = { number: 1, merged: true, merge_commit_sha: sha, title: 'release 2.5.5', body: 'Notes',
      user: {id: publisher}, base: {ref: 'main', repo: {full_name: repository}},
      head: {ref: 'release-please--branches--main', sha, repo: {full_name: repository}} };
    const proof = {repository, version: tag, tag, publisher_id: publisher, policy_version: 4, result: 'success',
      merge_commit: sha, candidate_head: sha, certified_tree: tree, pull_request: 1,
      certified_at: '2025-01-01T00:00:00Z', release_candidate: {ref: tag + '-rc.pr1.fixture', commit: sha},
      metadata_digest: metadata(merged)};
    const proposal = {proof, name: tag, notes: 'Notes'};
    const get = () => fs.existsSync(releaseFile) ? JSON.parse(fs.readFileSync(releaseFile)) : null;
    let labels = 0;
    const ctx = {
      config: { publisher: { id: publisher }, package_path: '.', mode: 'active', policy_version: 4 },
      repository, host: 'github.example.invalid', branch: 'main', releaseBranch: merged.head.ref, tag: () => tag,
      gitRaw, git, fetchBranch: () => git('rev-parse', 'HEAD'),
      jsonAt: (ref, file) => JSON.parse(git('show', ref + ':' + file)),
      ghEnv: () => ({...process.env, PATH: dir + path.delimiter + process.env.PATH,
        ASSET_FILE: assetFile, RELEASE_FILE: releaseFile, FAULT: error}),
      repoApi(endpoint) {
        if (endpoint === 'pulls/1') return merged;
        if (endpoint === 'releases/tags/' + tag) return get();
        if (endpoint === 'releases/assets/3') return fs.readFileSync(assetFile);
        if (endpoint.startsWith('issues/1/labels')) { labels += 1; return; }
        throw Error('unexpected fixture API ' + endpoint);
      },
    };
    const github = {
      async createRelease({name, tag: nameTag, notes, sha: commit}) {
        if (error === 'after-tag') throw Error('injected after tag');
        fs.writeFileSync(releaseFile, JSON.stringify({id: 33, name, tag_name: nameTag.toString(), body: notes,
          target_commitish: commit, author: { id: publisher }, prerelease: false, draft: false, assets: [],
          html_url: 'https://example.invalid/release'}), {flag: 'wx'});
      },
    };
    fs.writeFileSync(bin, `#!/usr/bin/env python3
import json, os, pathlib, sys
if os.environ["FAULT"] == "missing-certificate":
    sys.exit("injected before asset upload")
release=pathlib.Path(os.environ["RELEASE_FILE"])
asset=pathlib.Path(os.environ["ASSET_FILE"])
with asset.open("xb") as target:
    target.write(pathlib.Path(sys.argv[4]).read_bytes())
record=json.loads(release.read_text())
record["assets"]=[{"id":3,"name":"certification.json"}]
release.write_text(json.dumps(record))
if os.environ["FAULT"] == "after-upload":
    sys.exit("injected after asset upload")
`, {mode: 0o755});
    if (fault === 'wrong-tag') {
      git('push', 'origin', 'HEAD:refs/tags/' + tag);
      await assert.rejects(() => publish(ctx, github, proposal), /authorization/);
      assert.equal(get(), null);
      assert.equal(labels, 0);
      return;
    }
    if (fault === 'metadata-changed') {
      merged.body = 'Edited';
      await assert.rejects(() => publish(ctx, github, proposal), /metadata/);
      assert.equal(get(), null);
      assert.equal(labels, 0);
      return;
    }
    await assert.rejects(() => publish(ctx, github, proposal));
    assert.equal(Boolean(git('ls-remote', 'origin', 'refs/tags/' + tag)), fault !== 'before-tag');
    assert.equal(Boolean(get()), ['missing-certificate', 'after-upload'].includes(fault));
    error = '';
    if (fault !== 'before-tag') {
      await assert.rejects(() => publish(ctx, github, {...proposal, notes: 'Divergent approval'}));
    }
    await publish(ctx, github, proposal);
    await publish(ctx, github, proposal);
    assert.equal(get().id, 33);
    assert.deepEqual(JSON.parse(fs.readFileSync(assetFile)), proof);
    fs.writeFileSync(assetFile, 'divergent bytes');
    await assert.rejects(() => publish(ctx, github, proposal), /bytes/);
    assert.equal(fs.readFileSync(assetFile, 'utf8'), 'divergent bytes');
    assert.equal(git('ls-remote', '--refs', '--tags', 'origin').split('\n').length, 2);
  } finally {
    process.chdir(original);
    fs.rmSync(dir, {recursive: true, force: true});
  }
}

(async () => {
  for (const fault of ['before-tag', 'after-tag', 'missing-certificate', 'after-upload', 'wrong-tag', 'metadata-changed']) {
    await scenario(fault);
    console.log('PASS recovery:', fault);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
