// Observation only. A caller must never use a state as authorization to write.
const { ANCHOR, MANIFEST, SHA, VERSION, requireThat } = require('./context.cjs');
const { BaselineIntegrityError, resolveStableBaseline, releaseAndAsset, releaseTagRecord } = require('./baseline.cjs');

class CertificationEvidenceError extends Error {}
class PublicationDivergenceError extends Error {}

function sameLatest(latest, stable) {
  return stable.release_id === null ? latest === null :
    latest?.id === stable.release_id && latest.tag_name === stable.tag && !latest.draft && !latest.prerelease;
}

function exactRelease(release, proposal) {
  const { proof, name, notes } = proposal;
  return release?.author?.id === proof.publisher_id && release.name === name && release.body === notes &&
    release.tag_name === proof.tag && release.target_commitish === proof.merge_commit &&
    release.draft === false && release.prerelease === false;
}

function exactTag(ctx, ref, proposal) {
  const { proof, name, notes } = proposal;
  if (ref.object?.type !== 'tag' || !SHA.test(ref.object.sha)) return false;
  const tag = ctx.repoApi('git/tags/' + ref.object.sha);
  const { digest, text } = releaseTagRecord({ proof, name, notes });
  if (tag.tag !== proof.tag || tag.object?.type !== 'commit' || tag.object.sha !== proof.merge_commit ||
    tag.message?.trim() !== 'proposal-sha256 ' + digest) return false;
  if (ctx.gitRaw(['hash-object', '-t', 'tag', '--stdin'], { input: text }).trim() !== ref.object.sha) return false;
  ctx.git('fetch', '--quiet', '--no-tags', 'origin', 'refs/tags/' + proof.tag);
  return ctx.git('rev-parse', 'FETCH_HEAD') === ref.object.sha &&
    ctx.git('rev-parse', 'FETCH_HEAD^{commit}') === proof.merge_commit;
}

function mergedCandidate(ctx, tip) {
  const associated = ctx.repoApi('commits/' + tip + '/pulls?per_page=100', { paginate: true }).flat();
  const matches = associated.filter(pr => pr.head?.ref === ctx.releaseBranch && pr.base?.ref === ctx.branch);
  if (matches.length !== 1 || !Number.isSafeInteger(matches[0].number)) return null;
  const pr = ctx.repoApi('pulls/' + matches[0].number);
  return pr.number === matches[0].number && pr.merged && pr.state === 'closed' && pr.merge_commit_sha === tip &&
    pr.head?.repo?.full_name === ctx.repository && pr.base?.repo?.full_name === ctx.repository &&
    pr.head.ref === ctx.releaseBranch && pr.base.ref === ctx.branch &&
    pr.user?.id === ctx.config.publisher.id &&
    (!ctx.config.merge_actor_ids || ctx.config.merge_actor_ids.includes(pr.merged_by?.id)) ? pr : null;
}

async function inspectPublication(ctx, tip, authorize) {
  requireThat(SHA.test(tip), 'Expected the exact protected revision');
  const manifest = ctx.jsonAt(tip, MANIFEST);
  const version = manifest?.[ctx.config.package_path];
  requireThat(manifest && Object.keys(manifest).length === 1 && VERSION.test(version),
    'Manifest must contain the installed package and stable version');
  const tag = ctx.tag(version);
  const status = (state, extra = {}) => ({ state, tag, ...extra });

  const ref = ctx.repoApi('git/ref/tags/' + tag, { missing: true });
  if (ref && (!SHA.test(ref.object?.sha) || !['tag', 'commit'].includes(ref.object?.type))) {
    return status('divergent');
  }
  let publication;
  try {
    publication = releaseAndAsset(ctx, tag);
  } catch (error) {
    if (error instanceof BaselineIntegrityError) return status('divergent');
    throw error;
  }
  const { release, asset } = publication;
  const anchor = ctx.git('ls-tree', tip, '--', ANCHOR) ? ctx.jsonAt(tip, ANCHOR) : null;
  const anchored = anchor?.tag === tag || anchor?.version === version;
  if (!ref && release) return status('divergent');

  if (ref && (anchored || release && asset)) {
    try {
      const stable = resolveStableBaseline(ctx, tip);
      const latest = ctx.repoApi('releases/latest', { missing: true });
      return sameLatest(latest, stable) ? status('published', { stable }) : status('divergent');
    } catch (error) {
      if (error instanceof BaselineIntegrityError) return status('divergent');
      throw error;
    }
  }

  if (!ref && ctx.git('ls-remote', '--refs', 'origin', 'refs/tags/' + tag)) return status('divergent');
  if (anchored) return status('missing-tag');
  // A 404 alone is insufficient. Resolve the precise merged Release PR via trusted API data.
  const pr = mergedCandidate(ctx, tip);
  if (!pr) return status(ref ? 'divergent' : 'missing-tag');
  const parents = ctx.git('show', '-s', '--format=%P', tip);
  if (!SHA.test(parents)) return status('divergent');
  const tree = ctx.git('rev-parse', tip + '^{tree}');
  let proposal;
  try {
    proposal = await authorize({ pr, base: parents, merge: tip, tree, tag });
  } catch (error) {
    if (error instanceof CertificationEvidenceError) return status('invalid-evidence');
    if (error instanceof PublicationDivergenceError || error instanceof BaselineIntegrityError) {
      return status('divergent');
    }
    throw error;
  }
  const { proof } = proposal || {};
  if (!proof || proof.tag !== tag || proof.version !== version || proof.result !== 'success' ||
    proof.repository !== ctx.repository || proof.publisher_id !== ctx.config.publisher.id ||
    proof.pull_request !== pr.number || proof.candidate_head !== pr.head.sha ||
    proof.base !== parents || proof.merge_commit !== tip || proof.certified_tree !== tree || !proof.stable) {
    return status('divergent');
  }
  const latest = ctx.repoApi('releases/latest', { missing: true });
  if (!ref) {
    return sameLatest(latest, proof.stable) ? status('awaiting-publication', { proposal }) : status('divergent');
  }
  const matchingRelease = release && exactRelease(release, proposal);
  if (release && !matchingRelease || !exactTag(ctx, ref, proposal) ||
    !(sameLatest(latest, proof.stable) || matchingRelease && sameLatest(latest, { release_id: release.id, tag }))) {
    return status('divergent');
  }
  return status('recovery-required', { proposal });
}

module.exports = { inspectPublication, CertificationEvidenceError, PublicationDivergenceError };
