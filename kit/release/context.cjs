// Paths and identities come from a reviewed installation on the target branch.
const { execFileSync, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { BranchName } = require('release-please/build/src/util/branch-name');
const { TagName } = require('release-please/build/src/util/tag-name');
const { Version } = require('release-please/build/src/version');

const INSTALLATION = '.release/installation.json';
const POLICY = '.release/ci-policy.json';
const CONFIG = 'release-please-config.json';
const MANIFEST = '.release-please-manifest.json';
const ANCHOR = '.release/brownfield.json';
const SHA = /^[a-f0-9]{40}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const pathPattern = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/;

function requireThat(condition, message) {
  if (!condition) throw Error(message);
}
function safePath(value) {
  return typeof value === 'string' && pathPattern.test(value) &&
    !value.split('/').some(part => ['.', '..', '.git'].includes(part.toLowerCase()));
}
function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}
function metadata(pr) {
  return sha256(JSON.stringify([pr.title.trim(), (pr.body || '').trim()]));
}
function command(file, args, options = {}) {
  return execFileSync(file, args, { encoding: 'utf8', maxBuffer: 25 * 1024 * 1024, ...options });
}

class Context {
  constructor(config, env = process.env) {
    this.config = validateInstallation(config);
    this.env = env;
    this.host = new URL(config.github.server).hostname;
    this.repository = config.github.repository;
    this.repoPath = 'repos/' + this.repository;
    this.branch = config.branch;
    this.remoteRef = 'refs/remotes/origin/' + this.branch;
    this.branchRef = 'refs/heads/' + this.branch;
    this.releaseBranch = (config.tag.component ? BranchName.ofComponentTargetBranch(config.tag.component, this.branch) :
      BranchName.ofTargetBranch(this.branch)).toString();
    this.token = env.GH_TOKEN || '';
    if (env.GITHUB_ACTIONS === 'true') {
      requireThat(env.GITHUB_REPOSITORY === this.repository && env.GITHUB_SERVER_URL === config.github.server &&
        env.GITHUB_API_URL === config.github.api && env.GITHUB_GRAPHQL_URL === config.github.graphql,
      'Installation differs from the caller GitHub context');
      const { kit } = config;
      if (kit.source === 'shared') {
        requireThat(env.KIT_REPOSITORY === kit.repository && env.KIT_REVISION === kit.revision,
          'Loaded kit differs from the approved revision');
      } else {
        requireThat(SHA.test(env.KIT_REVISION) && env.KIT_REVISION === env.TRUSTED_BASE,
          'Local kit must be loaded from the protected base');
      }
      this.origin = this.git('remote', 'get-url', 'origin');
      requireThat([this.url, this.url + '.git'].includes(this.origin), 'Git origin differs from the consumer repository');
    }
  }
  get url() { return this.config.github.server + '/' + this.repository; }
  get revision() { return this.env.KIT_REVISION || this.env.TRUSTED_BASE; }
  gitRaw(args, options = {}) {
    const auth = 'AUTHORIZATION: basic ' + Buffer.from('x-access-token:' + this.token).toString('base64');
    const env = this.token ? {
      ...this.env, GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'http.' + (this.origin || this.url + '.git') + '.extraheader', GIT_CONFIG_VALUE_0: auth,
    } : this.env;
    return command('git', args, { env: { ...env, ...options.env }, input: options.input });
  }
  git(...args) { return this.gitRaw(args).trim(); }
  jsonAt(ref, path) { return JSON.parse(this.gitRaw(['show', ref + ':' + path])); }
  ghEnv() { return { ...this.env, GH_HOST: this.host, GH_TOKEN: this.token, GH_ENTERPRISE_TOKEN: this.token }; }
  api(path, options = {}) {
    const args = ['api', '--hostname', this.host];
    if (options.paginate) args.push('--paginate', '--slurp');
    if (options.method) args.push('--method', options.method);
    if (options.asset) args.push('-H', 'Accept: application/octet-stream');
    if (options.data !== undefined) args.push('--input', '-');
    const result = spawnSync('gh', [...args, path], {
      env: this.ghEnv(), encoding: options.raw ? null : 'utf8', maxBuffer: 25 * 1024 * 1024,
      input: options.data === undefined ? undefined : JSON.stringify(options.data),
    });
    if (result.status !== 0) {
      if (options.missing && /\(HTTP 404\)/.test(String(result.stderr))) return null;
      // A request can contain secrets or data from a PR. Report the operation only.
      throw Error('GitHub API request failed: ' + (options.method || 'GET') + ' ' + path);
    }
    if (options.raw) return result.stdout;
    return result.stdout ? JSON.parse(result.stdout) : null;
  }
  repoApi(path, options) { return this.api(this.repoPath + '/' + path, options); }
  tag(version) {
    requireThat(VERSION.test(version), 'Expected a stable version');
    const tag = this.config.tag;
    return new TagName(Version.parse(version), tag.component || undefined, tag.separator, tag.include_v).toString();
  }
  fetchBranch() {
    this.git('fetch', '--no-tags', '--quiet', 'origin', '+' + this.branchRef + ':' + this.remoteRef);
    return this.git('rev-parse', this.remoteRef);
  }
  protectedPolicy(ref) {
    const policy = this.jsonAt(ref, POLICY);
    const required = [
      INSTALLATION, CONFIG, this.config.ci.path, ...this.config.certification.policy_paths,
    ];
    if (this.git('ls-tree', ref, '--', ANCHOR)) required.push(ANCHOR);
    validatePolicy(policy, this.config, required);
    return { document: policy, blob: this.git('rev-parse', ref + ':' + POLICY) };
  }
  assertPolicy(ref, policy) {
    for (const [path, blob] of Object.entries(policy.document.blobs)) {
      const actual = this.git('ls-tree', ref, '--', path).split(/\s+/);
      requireThat(['100644', '100755'].includes(actual[0]) && actual[2] === blob, 'Unreviewed CI policy file: ' + path);
    }
    requireThat(this.git('rev-parse', ref + ':' + POLICY) === policy.blob, 'Unreviewed CI policy document');
  }
}

function validateInstallation(config) {
  requireThat(config?.schema === 1, 'Unknown installation schema');
  const { github, branch, tag, publisher, ci, certification, kit, policy_version, environment, mode } = config;
  requireThat(github && REPOSITORY.test(github.repository), 'Invalid consumer repository');
  const server = new URL(github.server);
  const publicGitHub = server.origin === 'https://github.com';
  const cloud = server.hostname.endsWith('.ghe.com');
  const apiHost = publicGitHub || cloud ? 'https://api.' + server.hostname : server.origin + '/api/v3';
  const graphql = publicGitHub || cloud ? apiHost + '/graphql' : server.origin + '/api/graphql';
  requireThat(server.origin === github.server && server.protocol === 'https:' && !server.port &&
    github.api === apiHost && github.graphql === graphql,
  'Incorrect GitHub server, API or GraphQL endpoint');
  requireThat(safePath(branch) && !branch.includes('..') && !branch.endsWith('.lock'), 'Invalid target branch');
  requireThat(environment === 'release' && ['preview', 'certify', 'active', 'disabled'].includes(mode), 'Invalid Environment or activation mode');
  requireThat(Number.isSafeInteger(publisher?.id) && publisher.id > 0 && /^[A-Za-z0-9-]+$/.test(publisher.login || ''),
    'Expected PAT publisher ID and login are required');
  requireThat(kit?.source === 'protected-base' ||
    (kit?.source === 'shared' && REPOSITORY.test(kit.repository) && SHA.test(kit.revision)), 'Invalid kit origin/revision');
  requireThat(tag && (tag.component === '' || /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(tag.component || '')), 'Invalid tag component');
  requireThat(tag && typeof tag.include_v === 'boolean' && ['-', '_', '/'].includes(tag.separator), 'Invalid tag convention');
  requireThat(config.package_path === '.' || safePath(config.package_path), 'Invalid module package path');
  requireThat(safePath(config.changelog_path) && policy_version === 4 &&
    (config.release_files === undefined || Array.isArray(config.release_files) && config.release_files.every(safePath)), 'Invalid changelog path or policy version');
  requireThat(Number.isSafeInteger(ci?.workflow_id) && ci.workflow_id > 0 &&
    /^\.github\/workflows\/[a-z0-9_-]+\.ya?ml$/.test(ci.path) &&
    Number.isSafeInteger(ci.integration_id) && ci.integration_id > 0 &&
    typeof ci.check === 'string' && ci.check.trim() && typeof ci.prepare_job === 'string' && ci.prepare_job.trim() &&
    /^[a-zA-Z0-9_-]+$/.test(ci.artifact_prefix) && Number.isSafeInteger(ci.comment_author_id) && ci.comment_author_id > 0,
  'Incomplete workflow, check, artifact or comment identity');
  requireThat(['reference', 'eks', 'ecs'].includes(certification?.adapter) && VERSION.test(certification.terraform_version) &&
    /^[a-zA-Z0-9_.-]+$/.test(certification.suite_revision) &&
    Array.isArray(certification.policy_paths) && certification.policy_paths.every(safePath) &&
    Array.isArray(certification.matrix) && certification.matrix.length > 0 &&
    [true, false].includes(certification.allow_retention), 'Invalid certification adapter configuration');
  const keys = ['contracts', 'fresh_installation', 'upgrade', 'plan_policy', 'critical_preservation', 'idempotency', 'runtime'];
  const matrixIds = new Set();
  for (const entry of certification.matrix) {
    requireThat(/^[a-z0-9_-]+$/.test(entry.id) && !matrixIds.has(entry.id) && typeof entry.job === 'string' &&
      entry.job.trim() && entry.job !== ci.check && entry.job !== ci.prepare_job &&
      Array.isArray(entry.required) && entry.required.length && entry.required.every(key => keys.includes(key)) &&
      entry.parameters && typeof entry.parameters === 'object' && !Array.isArray(entry.parameters), 'Invalid certification matrix entry');
    matrixIds.add(entry.id);
  }
  const mandatory = keys.filter(key => key !== 'runtime' || certification.adapter !== 'reference');
  requireThat(mandatory.every(key => certification.matrix.some(entry => entry.required.includes(key))),
    'Certification matrix drops a mandatory validation');
  if (config.merge_actor_ids !== undefined) {
    requireThat(Array.isArray(config.merge_actor_ids) && config.merge_actor_ids.length &&
      config.merge_actor_ids.every(id => Number.isSafeInteger(id) && id > 0), 'Invalid merge actor allowlist');
  }
  return config;
}

function validatePolicy(policy, config, paths) {
  requireThat(policy?.schema === 1 && policy.policy_version === config.policy_version &&
    policy.suite_revision === config.certification.suite_revision && policy.blobs &&
    Object.entries(policy.blobs).every(([path, blob]) => safePath(path) && SHA.test(blob)) &&
    paths.every(path => Object.hasOwn(policy.blobs, path)), 'Incomplete or incompatible reviewed CI policy');
}

function contextAt(ref = process.env.TRUSTED_BASE, env = process.env) {
  requireThat(SHA.test(ref), 'TRUSTED_BASE must identify a protected Git commit');
  const config = JSON.parse(command('git', ['show', ref + ':' + INSTALLATION]));
  return new Context(config, env);
}

function assertWriterContext(ctx) {
  const env = ctx.env;
  requireThat(env.GITHUB_ACTIONS === 'true' && env.GITHUB_REF === ctx.branchRef &&
    ['push', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME) &&
    env.PUBLICATION_ENVIRONMENT === ctx.config.environment && ['certify', 'active'].includes(ctx.config.mode),
  'Writer requires the protected target branch and publication Environment');
  requireThat(ctx.token.trim(), 'RELEASE_PLEASE_TOKEN is required in Environment release');
  const identity = ctx.api('user');
  const access = ctx.api(ctx.repoPath);
  requireThat(identity.id === ctx.config.publisher.id && identity.login.toLowerCase() === ctx.config.publisher.login.toLowerCase() &&
    access.full_name === ctx.repository && access.permissions?.push === true, 'Writer authentication or repository access differs from policy');
}

function loadEvent(env = process.env) {
  return JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
}

module.exports = {
  Context, INSTALLATION, POLICY, CONFIG, MANIFEST, ANCHOR, SHA, DIGEST, VERSION, REPOSITORY,
  command, contextAt, safePath, requireThat, sha256, metadata, assertWriterContext, loadEvent,
};
