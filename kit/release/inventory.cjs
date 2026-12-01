// Brownfield inventory. All GitHub operations are reads.
const { execFileSync } = require('node:child_process');
const { REPOSITORY, requireThat, safePath, VERSION, ANCHOR, MANIFEST } = require('./context.cjs');
const { TagName } = require('release-please/build/src/util/tag-name');

function run(bin, args, env = process.env) {
  return execFileSync(bin, args, { env, encoding: 'utf8', maxBuffer: 25 * 1024 * 1024 }).trim();
}
const git = (...args) => run('git', args);

function parseStable(tag) {
  try {
    const parsed = TagName.parse(tag);
    if (parsed && VERSION.test(parsed.version.toString()) && parsed.toString() === tag) {
      return { version: parsed.version.toString(), component: parsed.component || '', separator: parsed.separator,
        include_v: parsed.includeV };
    }
  } catch {
    // The inventory also lists non-stable tags without treating them as baselines.
  }
  return null;
}

function inventory(repository, branch, baselineTag, server) {
  requireThat(REPOSITORY.test(repository) && safePath(branch), 'Use inventory.cjs OWNER/REPOSITORY BRANCH [BASELINE_TAG] [SERVER]');
  const origin = new URL(server || 'https://github.com');
  requireThat(origin.protocol === 'https:' && origin.origin === (server || 'https://github.com'), 'Invalid GitHub server');
  const prefix = origin.origin + '/' + repository;
  requireThat([prefix, prefix + '.git', 'git@' + origin.hostname + ':' + repository + '.git'].includes(git('remote', 'get-url', 'origin')),
    'Run in the target module clone');
  const repo = (path, additional = [], optional = false) => {
    try {
      return JSON.parse(run('gh', ['api', '--hostname', origin.hostname, ...additional, 'repos/' + repository + path], {
        ...process.env, GH_HOST: origin.hostname,
      }));
    } catch (err) {
      if (optional && /\(HTTP 404\)/.test(String(err.stderr))) return null;
      throw err;
    }
  };
  const remote = repo('');
  const revision = git('rev-parse', 'refs/remotes/origin/' + branch);
  const branchApi = repo('/branches/' + encodeURIComponent(branch));
  requireThat(branchApi.commit.sha === revision, 'Fetch origin first. The local tracking branch differs from GitHub.');
  const releases = repo('/releases?per_page=100', ['--paginate', '--slurp']).flat();
  const latest = repo('/releases/latest', [], true);
  const workflows = repo('/actions/workflows?per_page=100', ['--paginate', '--slurp']).flatMap(page => page.workflows);
  const stable = [];
  const other = [];
  const firstParent = new Set(git('rev-list', '--first-parent', revision).split('\n'));
  for (const line of git('ls-remote', '--refs', '--tags', 'origin').split('\n').filter(Boolean)) {
    const [object, ref] = line.split('\t');
    const tag = ref.slice('refs/tags/'.length);
    const convention = parseStable(tag);
    if (!convention) { other.push(tag); continue; }
    let commit, tree;
    try {
      commit = git('rev-parse', '--verify', ref + '^{commit}');
      requireThat(git('rev-parse', ref) === object, 'Local tag differs from origin');
      tree = git('rev-parse', commit + '^{tree}');
    } catch {
      throw Error('Fetch or verify stable tag ' + tag + ' before inventory');
    }
    const release = releases.find(item => item.tag_name === tag);
    stable.push({ tag, object, commit, tree, convention, first_parent: firstParent.has(commit),
      release: release ? { id: release.id, url: release.html_url, draft: release.draft, prerelease: release.prerelease } : null });
  }
  const baseline = stable.find(item => item.tag === baselineTag);
  if (baselineTag) requireThat(baseline?.first_parent && !baseline.release?.draft && !baseline.release?.prerelease,
    'Selected baseline must be a published stable tag on the target branch first-parent history.');
  const manifestExists = git('ls-tree', revision, '--', MANIFEST);
  const changelogs = git('ls-tree', '-r', '--name-only', revision).split('\n').filter(path => /(^|\/)changelog[^/]*$/i.test(path));
  const anchor = baseline && {
    schema: 1, repository, kind: baseline.release ? 'github-release' : 'tag-only',
    tag: baseline.tag, version: baseline.convention.version, commit: baseline.commit, tree: baseline.tree,
    release_id: baseline.release?.id || null, latest: latest?.tag_name || null,
  };
  return {
    repository, default_branch: remote.default_branch, target_branch: branch, revision, stable_tags: stable, other_tags: other,
    github_releases: releases.map(item => ({ id: item.id, tag: item.tag_name, draft: item.draft, prerelease: item.prerelease })),
    github_latest: latest?.tag_name || null, changelogs,
    existing_manifest: manifestExists ? JSON.parse(git('show', revision + ':' + MANIFEST)) : null,
    release_automation_inventory: workflows.map(({ id, name, path, state }) => ({ id, name, path, state })),
    anchor_path: ANCHOR, selected_version: baseline?.convention.version || null, proposed_anchor: anchor || null,
    history_boundary: baseline?.commit || null,
    unpublished_commits: baseline ? git('log', '--first-parent', '--format=%H%x09%s', baseline.commit + '..' + revision).split('\n').filter(Boolean) : [],
    observations: baseline ? [
      ...(!baseline.release ? ['The selected tag has no GitHub Release. Review tag-only adoption.'] : []),
      ...(latest?.tag_name !== baseline.tag ? ['GitHub Latest differs from the selected baseline. Review both before activation.'] : []),
    ] : ['Select the version consumers actually use and rerun the inventory with its tag.'],
  };
}

if (require.main === module) {
  try { console.log(JSON.stringify(inventory(...process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { inventory, parseStable };
