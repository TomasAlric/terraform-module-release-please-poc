// Read-only. The trusted base is the only checkout. Fetch merge objects strictly as data.
const fs = require('node:fs');
const { Context, metadata, requireThat } = require('../../kit/release/context.cjs');
const { buildRequest, fetchSynthetic } = require('../../kit/release/preview.cjs');
const { render } = require('../../kit/release/compact-comment.cjs');
const config = require('../../.release/installation.json');

async function main() {
  const ctx = new Context({ ...config, mode: 'preview', branch: 'poc/certification-evolution' });
  const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH)).pull_request;
  const base = ctx.fetchBranch();
  const pr = ctx.repoApi('pulls/' + event.number);
  requireThat(pr.state === 'open' && pr.draft && pr.user.id === config.publisher.id &&
    pr.head.ref === 'poc/certification-comment-demo' && pr.head.sha === event.head.sha &&
    pr.base.sha === base && base === ctx.env.TRUSTED_BASE && base === ctx.git('rev-parse', 'HEAD') &&
    metadata(pr) === metadata(event), 'Outdated event or different draft');
  const merge = await fetchSynthetic(ctx, pr, base);
  const request = await buildRequest(ctx, pr, base, merge);
  // No candidate ref or certificate is issued by the demo. Keep the real Git coordinates.
  request.candidate = {};
  const body = render(ctx, request, 'SEM_RESULTADO');
  fs.appendFileSync(process.env.GITHUB_OUTPUT, 'body=' + JSON.stringify(body) + '\n');
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, body + '\n');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
