// All three forecasts and the reconciler use the same Release Please manifest pipeline.
const { Manifest } = require('release-please');
const { LocalGitHub } = require('release-please/build/src/local-github');
const { parseConventionalCommits } = require('release-please/build/src/commit');
const { Version } = require('release-please/build/src/version');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { mkdtempSync, rmSync } = require('node:fs');
const { CONFIG, MANIFEST, SHA, requireThat } = require('./context.cjs');

const logger = {
  trace() {}, debug() {}, info() {}, warn() {}, error() {},
};

class Snapshot extends LocalGitHub {
  constructor(ctx, base, stable, commits) {
    const [owner, repo] = ctx.repository.split('/');
    super({ owner, repo, defaultBranch: ctx.branch }, {}, process.cwd(), { logger });
    this.base = base;
    this.stable = stable;
    this.commits = commits;
    this.branch = ctx.branch;
  }
  ensureRef(ref) { return super.ensureRef(ref === this.branch ? this.base : ref); }
  async *releaseIterator() { yield { tagName: this.stable.tag, sha: this.stable.commit }; }
  async *mergeCommitIterator(_branch, options) {
    requireThat(!options?.maxResults || this.commits.length < options.maxResults,
      'Commit search depth does not reach the stable baseline');
    yield* this.commits;
    yield { sha: this.stable.commit, message: '', files: [] };
  }
}

function validateEngineConfig(ctx, base) {
  const config = ctx.jsonAt(base, CONFIG);
  const packages = config.packages || {};
  const packageConfig = packages[ctx.config.package_path];
  requireThat(Object.keys(packages).length === 1 && packageConfig?.['release-type'] === 'terraform-module',
    'Release Please must configure exactly one Terraform module');
  for (const options of [config, packageConfig]) {
    for (const key of ['last-release-sha', 'release-as', 'plugins', 'separate-pull-requests',
      'force-tag-creation', 'draft', 'prerelease', 'draft-pull-request', 'labels',
      'release-labels', 'skip-github-release', 'release-pr-title-pattern', 'component-no-space',
      'initial-version', 'extra-files', 'skip-changelog', 'changelog-type']) {
      requireThat(!Object.hasOwn(options, key), 'Release Please option is outside the supported contract: ' + key);
    }
  }
  const effective = { ...config, ...packageConfig };
  const { tag } = ctx.config;
  requireThat(effective['include-component-in-tag'] === Boolean(tag.component) &&
    (effective.component || '') === tag.component &&
    effective['include-v-in-tag'] === tag.include_v &&
    (effective['tag-separator'] || '-') === tag.separator, 'Tag settings differ between installation and Release Please');
  const packagePrefix = ctx.config.package_path === '.' ? '' : ctx.config.package_path + '/';
  requireThat(packagePrefix + (effective['changelog-path'] || 'CHANGELOG.md') === ctx.config.changelog_path,
    'Changelog settings differ between installation and Release Please');
  if (config['bootstrap-sha']) requireThat(SHA.test(config['bootstrap-sha']), 'Invalid bootstrap-sha');
}

function accumulatedCommits(ctx, base, stable) {
  const list = ctx.git('rev-list', '--first-parent', stable.commit + '..' + base);
  return list ? list.split('\n').map(sha => ({
    sha,
    message: ctx.gitRaw(['show', '-s', '--format=%B', sha]).trim(),
    files: ctx.gitRaw(['diff', '--name-only', '-z', sha + '^', sha]).split('\0').filter(Boolean),
  })) : [];
}

async function buildCandidate(ctx, base, stable, commits) {
  validateEngineConfig(ctx, base);
  const scm = new Snapshot(ctx, base, stable, commits);
  // This explicit audience is the branch name while every Git read is pinned to base.
  const manifest = await Manifest.fromManifest(scm, ctx.branch, CONFIG, MANIFEST, { logger });
  // The library's default notes use the wall clock. Bind the heading date to the
  // protected snapshot so a rerun after midnight reproduces the same bytes.
  const date = new Date(Number(ctx.git('show', '-s', '--format=%ct', base)) * 1000).toISOString().slice(0, 10);
  const strategies = manifest.getStrategiesByPath.bind(manifest);
  manifest.getStrategiesByPath = async () => {
    const installed = await strategies();
    for (const strategy of Object.values(installed)) {
      const notes = strategy.changelogNotes;
      const buildNotes = notes.buildNotes.bind(notes);
      notes.buildNotes = async (commits, options) => (await buildNotes(commits, {
        ...options, host: ctx.config.github.server,
      })).replace(/^(#{2,3} .*?) \(\d{4}-\d{2}-\d{2}\)/, '$1 (' + date + ')');
    }
    return installed;
  };
  const proposals = await manifest.buildPullRequests();
  requireThat(proposals.length <= 1, 'Expected one package proposal');
  if (!proposals.length) return null;
  const proposal = proposals[0];
  requireThat(proposal.headRefName === ctx.releaseBranch, 'Unexpected Release Please branch: ' + proposal.headRefName);
  const changes = await scm.buildChangeSet(proposal.updates, base);
  const allowed = new Set([
    MANIFEST, ctx.config.changelog_path, ...((ctx.config.release_files) || []),
  ]);
  for (const file of changes.keys()) requireThat(allowed.has(file), 'Unreviewed release file: ' + file);
  const version = JSON.parse(changes.get(MANIFEST).content)[ctx.config.package_path];
  requireThat(version && version === proposal.version.toString(), 'Release Please manifest differs from its proposal');
  return { proposal, version, tag: ctx.tag(version), changes };
}

function expectedTree(ctx, base, changes) {
  const dir = mkdtempSync(join(tmpdir(), 'terraform-release-index-'));
  const env = { GIT_INDEX_FILE: join(dir, 'index') };
  try {
    ctx.gitRaw(['read-tree', base], { env });
    for (const [file, update] of changes) {
      const oldMode = ctx.git('ls-tree', base, '--', file).split(/\s/)[0];
      requireThat(!oldMode || ['100644', '100755'].includes(oldMode), 'Unexpected release file mode: ' + file);
      const blob = ctx.gitRaw(['hash-object', '-w', '--stdin'], { input: update.content }).trim();
      ctx.gitRaw(['update-index', '--add', '--cacheinfo', oldMode || '100644', blob, file], { env });
    }
    return ctx.gitRaw(['write-tree'], { env }).trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function increment(from, to) {
  if (!to) return 'NONE';
  const current = Version.parse(from);
  const next = Version.parse(to);
  if (next.major > current.major) return 'MAJOR';
  if (next.minor > current.minor) return 'MINOR';
  requireThat(next.patch > current.patch, 'Release Please proposed a non-increasing version');
  return 'PATCH';
}

function breaking(commits) {
  return parseConventionalCommits(commits, logger).filter(item => item.breaking).map(item =>
    (item.notes || []).find(note => note.title.includes('BREAKING'))?.text || item.message);
}

module.exports = { Snapshot, accumulatedCommits, buildCandidate, expectedTree, increment, breaking, validateEngineConfig, logger };
