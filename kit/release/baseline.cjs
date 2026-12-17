// The manifest selects the version. The exact tag and release prove its origin.
const { ANCHOR, MANIFEST, VERSION, sha256 } = require('./context.cjs');

class BaselineIntegrityError extends Error {}

function requireThat(condition, message) {
  if (!condition) throw new BaselineIntegrityError(message);
}

function releaseAndAsset(ctx, tag) {
  const release = ctx.repoApi('releases/tags/' + encodeURIComponent(tag), { missing: true });
  const assets = (release?.assets || []).filter(asset => asset.name === 'certification.json');
  requireThat(assets.length <= 1, 'Ambiguous stable certificate assets');
  return { release, asset: assets[0] };
}

function certificate(ctx, asset) {
  requireThat(Number.isSafeInteger(asset?.id), 'Stable certificate asset is missing');
  return ctx.repoApi('releases/assets/' + asset.id, { asset: true, raw: true });
}

function validateBaseline(ctx, release, anchor, proof, tag, version, commit, tree) {
  if (release) {
    requireThat(release.tag_name === tag && !release.draft && !release.prerelease, 'Invalid stable GitHub Release');
  }
  if (anchor?.version === version || anchor?.tag === tag) {
    requireThat(anchor.schema === 1 && anchor.repository === ctx.repository && anchor.tag === tag &&
      anchor.version === version && anchor.commit === commit && anchor.tree === tree &&
      (anchor.kind === 'github-release' && release && anchor.release_id === release.id ||
      anchor.kind === 'tag-only' && !release && anchor.release_id === null),
    'Stable baseline differs from the reviewed adoption inventory');
    return;
  }
  requireThat(release && release.target_commitish === commit && proof?.repository === ctx.repository &&
    proof.version === version && proof.merge_commit === commit && proof.certified_tree === tree &&
    proof.result === 'success' && [1, 2, 3, 4].includes(proof.policy_version ?? 1),
  'No reviewed baseline or matching published certificate');
}

function releaseTagRecord({ proof, name, notes }) {
  const digest = sha256(JSON.stringify({ proof, name, notes }));
  const timestamp = Date.parse(proof.certified_at) / 1000;
  requireThat(Number.isSafeInteger(timestamp), 'Invalid certification timestamp');
  const text = 'object ' + proof.merge_commit + '\ntype commit\ntag ' + proof.tag +
    '\ntagger Terraform Release <release@users.noreply.github.com> ' + timestamp +
    ' +0000\n\nproposal-sha256 ' + digest + '\n';
  return { digest, text };
}

function verifyAnnotation(ctx, ref, commit, release, proof) {
  if ((proof.policy_version || 1) < 3) return null;
  const target = ctx.repoApi('git/tags/' + ref.object.sha);
  const digest = sha256(JSON.stringify({ proof, name: release.name, notes: release.body }));
  requireThat(ref.object.type === 'tag' && target.object.type === 'commit' &&
    target.object.sha === commit && target.tag === release.tag_name &&
    target.message.trim() === 'proposal-sha256 ' + digest, 'Annotated tag differs from the published proposal');
  return digest;
}

function resolveStableBaseline(ctx, base, { historical = false } = {}) {
  const manifest = ctx.jsonAt(base, MANIFEST);
  const version = manifest[ctx.config.package_path];
  requireThat(Object.keys(manifest).length === 1 && VERSION.test(version), 'Manifest must contain the installed package and stable version');
  const tag = ctx.tag(version);
  const ref = ctx.repoApi('git/ref/tags/' + tag);
  ctx.git('fetch', '--quiet', '--no-tags', 'origin', 'refs/tags/' + tag);
  const commit = ctx.git('rev-parse', 'FETCH_HEAD^{commit}');
  const tree = ctx.git('rev-parse', commit + '^{tree}');
  requireThat(ctx.git('rev-parse', 'FETCH_HEAD') === ref.object.sha, 'Git and API disagree on the stable tag');
  requireThat(ctx.git('rev-list', '--first-parent', base).split('\n').includes(commit),
    'Stable baseline must be on the first-parent history of the target branch');
  const anchor = ctx.git('ls-tree', base, '--', ANCHOR) ? ctx.jsonAt(base, ANCHOR) : null;
  const anchored = anchor?.version === version || anchor?.tag === tag;
  const { release, asset } = releaseAndAsset(ctx, tag);
  const bytes = anchored ? null : certificate(ctx, asset);
  let proof = null;
  if (bytes) {
    try {
      proof = JSON.parse(bytes);
    } catch {
      throw new BaselineIntegrityError('Malformed stable certificate');
    }
  }
  validateBaseline(ctx, release, anchor, proof, tag, version, commit, tree);
  if (anchored && !historical) {
    const latest = ctx.repoApi('releases/latest', { missing: true });
    requireThat(anchor.latest === (latest?.tag_name || null), 'GitHub Latest differs from the reviewed adoption inventory');
  } else if (!anchored) {
    verifyAnnotation(ctx, ref, commit, release, proof);
  }
  return { tag, version, commit, tree, release_id: release?.id || null, kind: anchored ? anchor.kind : 'certified' };
}

module.exports = { BaselineIntegrityError, resolveStableBaseline, validateBaseline, verifyAnnotation, releaseTagRecord, releaseAndAsset, certificate };
