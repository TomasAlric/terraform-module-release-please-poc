// The Release Please proposal determines the entire tree. Only branch transport is customized.
const { requireThat } = require('./context.cjs');
const { resolveStableBaseline } = require('./baseline.cjs');
const { forecast } = require('./preview.cjs');
const { expectedTree } = require('./engine.cjs');

async function reconcile(ctx, base) {
  requireThat(ctx.fetchBranch() === base, 'Target branch advanced. Reconcile the newer revision.');
  const { pending } = await forecast(ctx, base, resolveStableBaseline(ctx, base));
  const prs = ctx.repoApi('pulls?state=open&base=' + encodeURIComponent(ctx.branch) +
    '&head=' + encodeURIComponent(ctx.repository.split('/')[0] + ':' + ctx.releaseBranch) + '&per_page=100');
  requireThat(prs.length <= 1 && (!prs.length || prs[0].user.id === ctx.config.publisher.id),
    'Unexpected owner or multiple Release PRs for the release branch');
  if (!pending) {
    // A revert can remove the final eligible change. Leave the closed PR and its branch in Git.
    if (prs.length) ctx.repoApi('pulls/' + prs[0].number, { method: 'PATCH', data: { state: 'closed' } });
    return;
  }
  const tree = expectedTree(ctx, base, pending.changes);
  const ref = 'refs/heads/' + ctx.releaseBranch;
  const old = ctx.git('ls-remote', '--refs', 'origin', ref).split(/\s+/)[0];
  if (old) ctx.git('fetch', '--quiet', '--no-tags', 'origin', ref);
  const title = pending.proposal.title.toString();
  const body = pending.proposal.body.toString();
  requireThat(ctx.fetchBranch() === base, 'Target branch advanced during reconciliation');
  const parent = old ? ctx.git('show', '-s', '--format=%P', old).split(' ')[0] : '';
  // Publish metadata first on an existing PR. The subsequent synchronize sees the new head and text.
  if (prs[0] && (prs[0].title !== title || (prs[0].body || '').trim() !== body.trim())) {
    ctx.repoApi('pulls/' + prs[0].number, { method: 'PATCH', data: { title, body } });
  }
  if (!old || ctx.git('rev-parse', old + '^{tree}') !== tree || parent !== base) {
    const parents = ['-p', base];
    if (old && old !== base && ctx.git('merge-base', old, base) !== old) parents.push('-p', old);
    const sha = ctx.gitRaw(['commit-tree', tree, ...parents, '-m', title], {
      env: {
        GIT_AUTHOR_NAME: 'Release Please', GIT_COMMITTER_NAME: 'Release Please',
        GIT_AUTHOR_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
        GIT_COMMITTER_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
      },
    }).trim();
    ctx.git('push', 'origin', sha + ':' + ref);
  }
  const number = prs[0]?.number || ctx.repoApi('pulls', {
    method: 'POST', data: { title, body, base: ctx.branch, head: ctx.releaseBranch },
  }).number;
  if (!prs[0]?.labels.some(label => label.name === 'autorelease: pending')) {
    ctx.repoApi('issues/' + number + '/labels', { method: 'POST', data: { labels: ['autorelease: pending'] } });
  }
  console.log('Release PR #' + number + ' · ' + pending.tag + ' · ' + tree);
}

module.exports = { reconcile };
