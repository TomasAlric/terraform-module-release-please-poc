// The writer uses only built-in Node modules and the existing base-branch upsert.
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { upsert } = require('../../kit/release/comment.cjs');
const config = require('../../.release/installation.json');
const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH)).pull_request;
const body = JSON.parse(process.env.PREVIEW);
assert.equal(process.env.GITHUB_REPOSITORY, config.github.repository);
assert.match(body, /^<!-- release-impact-certification-marker:v2 -->\n## Release & Certification\n/);
assert.ok(body.includes('**Certificação** · ⚪ Sem resultado verificável') && !body.includes('✅'));
function repoApi(path, options = {}) {
  const args = ['api', 'repos/' + config.github.repository + '/' + path];
  if (options.paginate) args.push('--paginate', '--slurp');
  if (options.method) args.push('--method', options.method, '--input', '-');
  return JSON.parse(execFileSync('gh', args, {input: JSON.stringify(options.data), encoding: 'utf8'}));
}
const pr = repoApi('pulls/' + event.number);
assert.ok(pr.draft && pr.state === 'open' && pr.user.id === config.publisher.id);
assert.equal(pr.base.ref, 'poc/certification-evolution');
assert.equal(pr.head.ref, 'poc/certification-comment-demo');
for (const side of ['base', 'head']) {
  assert.equal(pr[side].repo.full_name, config.github.repository);
  assert.equal(pr[side].sha, event[side].sha);
}
assert.deepEqual([pr.title, pr.body], [event.title, event.body]);
upsert({ config, repoApi }, pr, body);
