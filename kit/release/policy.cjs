const { contextAt, INSTALLATION, CONFIG, ANCHOR, POLICY, safePath, requireThat } = require('./context.cjs');

const [operation, ref, ...extra] = process.argv.slice(2);
try {
  const ctx = contextAt(ref);
  if (operation === 'check') {
    ctx.assertPolicy(ref, ctx.protectedPolicy(ref));
    console.log('Reviewed CI policy matches ' + ref);
  } else {
    requireThat(operation === 'generate' && extra.every(safePath), 'Use policy.cjs generate|check SHA [path ...]');
    const paths = new Set([INSTALLATION, CONFIG, ctx.config.ci.path, ...ctx.config.certification.policy_paths, ...extra]);
    if (ctx.git('ls-tree', ref, '--', ANCHOR)) paths.add(ANCHOR);
    paths.delete(POLICY);
    const blobs = {};
    for (const path of [...paths].sort()) {
      const [mode, type, sha] = ctx.git('ls-tree', ref, '--', path).split(/\s+/);
      requireThat(type === 'blob' && ['100644', '100755'].includes(mode), 'Policy file is not a tracked regular file: ' + path);
      blobs[path] = sha;
    }
    console.log(JSON.stringify({ schema: 1, policy_version: ctx.config.policy_version,
      suite_revision: ctx.config.certification.suite_revision, blobs }, null, 2));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
