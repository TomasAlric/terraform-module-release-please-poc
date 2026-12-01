const assert = require('node:assert/strict');
const path = require('node:path');
const root = process.env.KIT_ROOT || path.resolve(__dirname, '../..');
const { Context, assertWriterContext } = require(root + '/release/context.cjs');

const config = {
  schema: 1, github: { server: 'https://github.com', api: 'https://api.github.com',
    graphql: 'https://api.github.com/graphql', repository: 'example-org/modules-eks' },
  branch: 'delivery', version: 1, package_path: '.', changelog_path: 'CHANGELOG.md',
  tag: {component: '', include_v: false, separator: '-'},
  environment: 'release', mode: 'active', publisher: {id: 775, login: 'certified-publisher'},
  kit: { source: 'protected-base' }, policy_version: 4, ci: {
    workflow_id: 11, path: '.github/workflows/ci.yml', integration_id: 67, check: 'Gate',
    prepare_job: 'Prepare', artifact_prefix: 'certificate', comment_author_id: 98,
  },
  certification: {adapter: 'eks', suite_revision: 'adoption-1', terraform_version: '1.6.6', policy_paths: [],
    allow_retention: false, matrix: [{id: 'scenario', job: 'Test', parameters: {provisions: true},
      required: ['contracts','fresh_installation','upgrade','plan_policy','critical_preservation','idempotency','runtime']}]},
};

const ctx = new Context(config, {GH_TOKEN: 'configured'});
Object.assign(ctx.env, {
  GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/delivery', GITHUB_EVENT_NAME: 'push', PUBLICATION_ENVIRONMENT: 'release',
});
ctx.api = name => name === 'user' ? config.publisher : {full_name: config.github.repository, permissions: {push: true}};
assertWriterContext(ctx);
assert.equal(ctx.tag('0.5.1'), '0.5.1');
for (const [env, reason] of [[{GITHUB_REF: 'refs/heads/feature'}, /protected target/],
  [{GITHUB_EVENT_NAME: 'pull_request_target'}, /protected target/],
  [{PUBLICATION_ENVIRONMENT: 'test'}, /protected target/]]) {
  assert.throws(() => assertWriterContext({...ctx, branchRef: ctx.branchRef, env: {...ctx.env, ...env}}), reason);
}
assert.throws(() => assertWriterContext({...ctx, token: ' ', branchRef: ctx.branchRef}), /RELEASE_PLEASE_TOKEN/);
const impostor = {...ctx, branchRef: ctx.branchRef, api: () => ({id: 456, login: 'different-publisher'})};
assert.throws(() => assertWriterContext(impostor), /authentication/);
assert.throws(() => new Context({...config, github: {...config.github, api: 'https://unrelated.invalid'}}), /endpoint/);
assert.throws(() => new Context({...config, certification: {...config.certification, matrix: []}}), /matrix|adapter/);
console.log('PASS: environment, branch, credential, publisher identity and portable configuration');
