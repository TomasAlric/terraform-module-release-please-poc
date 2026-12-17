const { requireThat, SHA } = require('./context.cjs');
const { candidateRef } = require('./preview.cjs');

function remoteCandidate(ctx, candidate) {
  const ref = 'refs/tags/' + candidate.ref;
  return ctx.git('ls-remote', '--refs', 'origin', ref).split(/\s+/)[0];
}

function createCandidateRef(ctx, request) {
  const { candidate, pr_number: number } = request;
  const tag = candidateRef(request.forecast.combined.tag, number, request.head, request.base, request.tested);
  requireThat(['certify', 'active', 'disabled'].includes(ctx.config.mode) && request.repository === ctx.repository &&
    candidate.ref === tag && SHA.test(candidate.commit) && candidate.tree === request.tree &&
    ctx.git('rev-parse', candidate.commit + '^{tree}') === request.tree, 'Invalid immutable candidate coordinates');
  const lookup = () => remoteCandidate(ctx, candidate);
  if (!lookup()) {
    try {
      ctx.repoApi('git/refs', { method: 'POST', data: { ref: 'refs/tags/' + tag, sha: candidate.commit } });
    } catch (error) {
      if (!lookup()) throw error;
    }
  }
  requireThat(lookup() === candidate.commit, 'Existing candidate tag points to another commit');
  return tag;
}

function createCandidate(ctx, request) {
  const { candidate, pr_number: number } = request;
  const tag = createCandidateRef(ctx, request);
  const lookup = () => remoteCandidate(ctx, candidate);
  if (!candidate.prerelease) return ctx.url + '/tree/' + tag;
  const releasePath = 'releases/tags/' + encodeURIComponent(tag);
  let release = ctx.repoApi(releasePath, { missing: true });
  if (!release) {
    try {
      release = ctx.repoApi('releases', { method: 'POST', data: {
        tag_name: tag, target_commitish: candidate.commit, name: tag + ' (PR #' + number + ')',
        body: 'Immutable certification candidate for #' + number + '.\n\nTree: `' + request.tree + '`.',
        draft: false, prerelease: true, make_latest: 'false',
      } });
    } catch (error) {
      release = ctx.repoApi(releasePath, { missing: true });
      if (!release) throw error;
    }
  }
  requireThat(release.prerelease && !release.draft && release.tag_name === tag &&
    release.target_commitish === candidate.commit && lookup() === candidate.commit, 'Existing prerelease differs from the immutable candidate');
  return release.html_url;
}

module.exports = { createCandidate, createCandidateRef, remoteCandidate };
