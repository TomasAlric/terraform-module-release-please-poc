// Simulated GitHub data. Gate reports come from the exported aggregate-gate.py.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = process.env.KIT_ROOT || path.resolve(__dirname, '../..');
const { metadata, sha256 } = require(root + '/release/context.cjs');
const previous = require(root + '/release/comment.cjs');
const publication = require(root + '/release/publication.cjs');
const { render, renderForRun, failureSummary, upsert } = require(root + '/release/compact-comment.cjs');

const repo = {full_name: 'example/modules-cluster'};
const ci = {workflow_id: 52, path: '.github/workflows/ci.yml', comment_author_id: 53};
const pr = {
  number: 6, state: 'open', title: 'fix: repair output', body: '',
  head: {ref: 'feature', sha: 'b'.repeat(40), repo}, base: {ref: 'main', sha: 'c'.repeat(40), repo},
};
const run = {
  id: 97, run_attempt: 3, workflow_id: ci.workflow_id, path: ci.path, event: 'pull_request',
  head_sha: pr.head.sha, head_branch: pr.head.ref, repository: repo, head_repository: repo,
  pull_requests: [{number: pr.number}], status: 'completed', conclusion: 'success',
};
const ctx = {
  branch: pr.base.ref, repository: repo.full_name, url: 'https://github.example.invalid/' + repo.full_name,
  config: {ci},
  repoApi(endpoint) {
    assert.equal(endpoint, 'actions/workflows/52/runs?head_sha=' + pr.head.sha + '&event=pull_request&per_page=1');
    return {workflow_runs: [latest]};
  },
};
const matrix = require('../../../.release/installation.json').certification.matrix;
const request = {
  repository: ctx.repository, head: pr.head.sha, base: pr.base.sha, tested: 'a'.repeat(40), tree: 'e'.repeat(40),
  pr_number: pr.number, metadata_digest: metadata(pr), release_pr: false,
  workflow: {id: ci.workflow_id, run_id: run.id, attempt: run.run_attempt},
  stable: {tag: 'v3.8.4', commit: 'd'.repeat(40)},
  candidate: {ref: 'v3.9.0-rc.pr6.synthetic', commit: pr.head.sha, tree: 'e'.repeat(40)},
  forecast: {
    individual: {tag: 'v3.8.5', increment: 'PATCH'}, accumulated: {tag: 'v3.9.0', increment: 'MINOR'},
    combined: {tag: 'v3.9.0', increment: 'MINOR'}, breaking: {individual: [], accumulated: []},
  },
  matrix, allow_retention: false, evidence_reuse: {reused: false},
};

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'compact-comment-'));
const digest = '1'.repeat(64);
const checks = ['contracts', 'fresh_installation', 'upgrade', 'plan_policy', 'critical_preservation', 'idempotency', 'runtime'];
function gate(input, mutate, expected = 'FAIL') {
  const jobs = {};
  for (const entry of input.matrix) {
    const report = {
      id: entry.id, producer: {...input.workflow, job: entry.job}, parameters: entry.parameters,
      candidate: input.candidate, downloaded: {candidate: input.candidate, stable: input.stable},
      checks: Object.fromEntries(checks.map(key => [key, entry.required.includes(key) ? 'PASS' : 'NOT_APPLICABLE'])),
      cleanup: entry.parameters.provisions
        ? {status: 'DESTROYED', remaining: 0, inventory_sha256: digest} : {status: 'NOT_APPLICABLE'},
      state_lineage: {before: digest, after: digest}, report_sha256: digest,
      critical_resources: [{address: 'module.cluster.terraform_data.cluster', before: digest, after: digest}],
    };
    if (entry.required.includes('plan_policy')) {
      report.plan = {sha256: digest, before_apply: true, counts: {create: 0, update: 1, replace: 0, delete: 0}};
    }
    mutate(report);
    jobs[entry.job] = {result: 'success', reports: [report]};
  }
  const source = path.join(work, 'gate-input.json');
  const target = path.join(work, 'gate-report.json');
  fs.writeFileSync(source, JSON.stringify({request: input, results: {prepare: 'success', jobs}}));
  const result = spawnSync('python3', [root + '/certification/aggregate-gate.py', source, target,
    'checks-' + input.workflow.run_id + '-' + input.workflow.attempt], {encoding: 'utf8'});
  assert.equal(result.status, expected === 'PASS' ? 0 : 1, result.stdout + result.stderr);
  const bytes = fs.readFileSync(target);
  const report = JSON.parse(bytes);
  assert.equal(report.result, expected);
  if (expected === 'PASS') assert.ok(result.stdout.includes('CERTIFICATION_REPORT_SHA256=' + sha256(bytes)));
  return {...report, reportDigest: sha256(bytes)};
}

function snapshot(name, actual) {
  const pathName = path.join(__dirname, '../../../docs', 'compact-' + name + '.md');
  const content = '> Exemplo simulado com repositório, versões e execução fictícios.\n\n' + actual + '\n';
  if (process.argv.includes('--update-snapshots')) fs.writeFileSync(pathName, content);
  assert.equal(fs.readFileSync(pathName, 'utf8'), content);
}

let latest = run;
const originalVerifier = publication.verifiedEvidence;
try {
  assert.equal(upsert, previous.upsert);
  const passed = gate(request, () => {}, 'PASS');
  const evidence = {
    run_id: run.id, attempt: run.run_attempt, scenarios: passed.scenarios,
    upgrade_impact: passed.upgrade_impact, artifact: {id: 88, report_sha256: passed.reportDigest},
  };
  // The companion evidence.py suite exercises the production verifier and its failure modes.
  publication.verifiedEvidence = (context, pull, expected, selection) => {
    assert.deepEqual(expected, passed.request);
    assert.deepEqual(selection, [run.id, run.run_attempt]);
    return evidence;
  };
  const approved = renderForRun(ctx, pr, request, run);
  assert.match(approved, /✅ Aprovada/);
  assert.match(approved, /Impacto agregado.*~1 atualizar/);
  assert.match(approved, /actions\/runs\/97\/attempts\/3/);
  assert.ok(!approved.includes('Runtime'));
  snapshot('before', previous.render(ctx, request, 'APROVADA', '', evidence));
  snapshot('after', approved);
  assert.match(render(ctx, request, 'APROVADA'), /Sem resultado verificável/);
  assert.match(renderForRun(ctx, pr, request, null), /Sem resultado verificável/);
  for (const [status, conclusion, label] of [
    ['in_progress', null, 'Pendente'], ['completed', 'cancelled', 'Cancelada'],
    ['completed', 'failure', 'Reprovada'], ['completed', 'skipped', 'Sem resultado'],
  ]) {
    latest = {...run, status, conclusion};
    const text = renderForRun(ctx, pr, request, latest);
    assert.ok(text.includes(label));
    assert.doesNotMatch(text, /Aprovada|Impacto agregado|Passou|artifacts/);
    if (conclusion === 'failure') assert.match(text, /Sem confirmação .*Política do plano .*Preservação/);
  }
  for (const patch of [{number: 7}, {title: 'feat: add output'}, {body: 'New description'},
    {head: {...pr.head, sha: 'f'.repeat(40)}}, {base: {...pr.base, sha: 'f'.repeat(40)}}]) {
    const text = renderForRun(ctx, {...pr, ...patch}, request, run);
    assert.match(text, /Invalidada/);
    assert.doesNotMatch(text, /Aprovada|actions\/runs|v3\.9\.0|Passou/);
  }
  latest = run;
  for (const patch of [{pr_number: 7}, {tree: 'f'.repeat(40)},
    {stable: {tag: 'v3.8.5', commit: '7'.repeat(40)}}, {candidate: {...request.candidate, commit: '7'.repeat(40)}}]) {
    assert.match(renderForRun(ctx, pr, {...request, ...patch}, run), /Invalidada/);
  }
  for (const patch of [{pull_requests: [{number: 7}]}, {head_branch: 'other'}, {workflow_id: 82},
    {id: 98}, {run_attempt: 2}, {head_repository: {full_name: 'other/repo'}}]) {
    assert.match(renderForRun(ctx, pr, request, {...run, ...patch}), /Invalidada/);
  }
  const verified = publication.verifiedEvidence;
  for (const change of [
    receipt => { receipt.run_id = 98; }, receipt => { receipt.attempt = 1; },
    receipt => { delete receipt.artifact; }, receipt => { delete receipt.artifact.report_sha256; },
    receipt => { delete receipt.upgrade_impact.update; }, receipt => { receipt.scenarios.pop(); },
    receipt => { receipt.scenarios.push(receipt.scenarios[0]); },
    ...['SKIPPED', 'NOT_RUN', 'NOT_APPLICABLE', 'DESTROYED', 'RETAINED', null].map(status =>
      receipt => { receipt.scenarios.find(s => s.id === 'contracts').checks.contracts = status; }),
    ...['PASS', 'RETAINED', 'NOT_APPLICABLE', 'FAILED'].map(status =>
      receipt => { receipt.scenarios.find(s => s.id === 'fresh').cleanup.status = status; }),
  ]) {
    const receipt = structuredClone(evidence);
    change(receipt);
    publication.verifiedEvidence = () => receipt;
    const text = renderForRun(ctx, pr, request, run);
    assert.match(text, /Sem resultado verificável/);
    assert.doesNotMatch(text, /Aprovada|Passou|Impacto agregado|artifacts/);
  }
  publication.verifiedEvidence = () => {
    latest = {...run, run_attempt: 4};
    return evidence;
  };
  assert.match(renderForRun(ctx, pr, request, run), /Invalidada/);
  publication.verifiedEvidence = verified;
  latest = {...run, run_attempt: 4, status: 'queued', conclusion: null};
  assert.match(renderForRun(ctx, pr, request, run), /Invalidada/);
  assert.match(renderForRun(ctx, pr, request, latest), /Pendente/);
  latest = {...run, run_attempt: 4};
  assert.match(renderForRun(ctx, pr, request, latest), /Invalidada/);
  const recertified = gate({...request, workflow: {...request.workflow, attempt: 4}}, () => {}, 'PASS');
  publication.verifiedEvidence = () => ({...evidence, scenarios: recertified.scenarios,
    attempt: 4, artifact: {id: 89, report_sha256: recertified.reportDigest}});
  assert.match(renderForRun(ctx, pr, request, latest), /Aprovada[\s\S]*attempts\/4/);
  const edited = {...pr, title: 'fix: preserve output', body: 'New context'};
  const renewed = {...request, metadata_digest: metadata(edited), stable: {tag: 'v3.8.5', commit: '7'.repeat(40)},
    workflow: {...request.workflow, run_id: 98, attempt: 1}};
  assert.match(renderForRun(ctx, edited, request, latest), /Invalidada/);
  latest = {...run, id: 98, run_attempt: 1};
  const newBaseline = gate(renewed, () => {}, 'PASS');
  publication.verifiedEvidence = (context, pull, expected, selection) => {
    assert.deepEqual(expected, newBaseline.request);
    assert.deepEqual(selection, [98, 1]);
    return {...evidence, run_id: 98, attempt: 1, scenarios: newBaseline.scenarios,
      artifact: {id: 90, report_sha256: newBaseline.reportDigest}};
  };
  const updated = renderForRun(ctx, edited, renewed, latest);
  assert.match(updated, /v3\.8\.5 → previsão v3\.9\.0[\s\S]*Aprovada[\s\S]*runs\/98\/attempts\/1/);
  assert.doesNotMatch(updated, /v3\.8\.4|runs\/97|artifacts\/88/);
  publication.verifiedEvidence = () => { throw Error('No authenticated report'); };
  assert.match(renderForRun(ctx, pr, request, latest), /Invalidada/);
  const all = structuredClone(request);
  all.matrix.find(entry => entry.id === 'upgrade').required.push('runtime');
  for (const [id, change, label] of [
    ['contracts', r => { r.checks.contracts = 'FAIL'; }, /Contratos Terraform .*Falhou/],
    ['upgrade', r => { r.checks.upgrade = 'NOT_RUN'; delete r.plan; }, /Brownfield .*Não executado/],
    ['upgrade', r => { r.checks.plan_policy = 'NOT_APPLICABLE'; }, /Política do plano .*Não se aplica/],
    ['upgrade', r => { r.checks.runtime = 'FAIL'; }, /Runtime .*Falhou/],
    ['fresh', r => { r.cleanup.status = 'FAILED'; }, /Cleanup .*Falhou/],
    ['upgrade', r => { r.plan.counts.replace = 1; r.checks.critical_preservation = 'FAIL'; },
      /Política do plano .*Falhou[\s\S]*Preservação de recursos críticos .*Falhou[\s\S]*1 substituir/],
    ['upgrade', r => { r.plan.counts.delete = 1; }, /Política do plano .*Falhou[\s\S]*−1 excluir/],
  ]) {
    const failed = gate(all, report => { if (report.id === id) change(report); });
    const text = failureSummary(ctx, all, failed);
    assert.match(text, label);
    assert.match(text, /Reprovada/);
    assert.doesNotMatch(text, /Aprovada|artifacts/);
    if (!failed.scenarios.find(s => s.id === 'upgrade').plan) assert.doesNotMatch(text, /Impacto agregado/);
  }
  const dirty = structuredClone(request);
  dirty.forecast.breaking.individual.push('Do not publish this @mention <script>secret</script>');
  assert.match(render(ctx, dirty, 'PENDENTE'), /Mudança incompatível declarada/);
  assert.doesNotMatch(render(ctx, dirty, 'PENDENTE'), /mention|script|secret/);
  const comment = {user: {id: ci.comment_author_id}, id: 19, body: approved};
  const impostor = {...comment, user: {id: 81}, id: 33};
  const writes = [];
  ctx.repoApi = (endpoint, options) => {
    if (options.paginate) return [[impostor], [comment]];
    writes.push([endpoint, options.method]);
    comment.body = options.data.body;
  };
  upsert(ctx, pr, approved);
  const invalid = render(ctx, request, 'INVALIDADA');
  upsert(ctx, pr, invalid);
  upsert(ctx, pr, invalid);
  assert.deepEqual(writes, [['issues/comments/19', 'PATCH']]);
  upsert(ctx, edited, updated);
  upsert(ctx, edited, updated);
  assert.deepEqual(writes, [['issues/comments/19', 'PATCH'], ['issues/comments/19', 'PATCH']]);
  assert.equal(comment.body, updated);
  assert.equal(impostor.body, approved);
  ctx.repoApi = () => [[comment, comment]];
  assert.throws(() => upsert(ctx, pr, approved), /Multiple managed comments/);
  console.log('PASS: compact comment, snapshots, v4 gate reports, run and metadata changes, cancellation and upsert');
} finally {
  publication.verifiedEvidence = originalVerifier;
  fs.rmSync(work, {recursive: true, force: true});
}
