// Adapt the existing terraform_data suites to the certification evidence contract.
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { isDeepStrictEqual } = require('node:util');

const sha256 = data => createHash('sha256').update(data).digest('hex');
const keys = ['contracts', 'fresh_installation', 'upgrade', 'plan_policy', 'critical_preservation', 'idempotency', 'runtime'];

function main() {
  const [requestPath, id, output, checkout] = process.argv.slice(2);
  const request = JSON.parse(readFileSync(requestPath));
  const scenario = request.matrix.find(entry => entry.id === id);
  if (request.adapter !== 'reference' || !scenario || request.workflow.run_id !== Number(process.env.GITHUB_RUN_ID) ||
      request.workflow.attempt !== Number(process.env.GITHUB_RUN_ATTEMPT)) throw Error('Unexpected certification request');
  const git = (...args) => spawnSync('git', args, { cwd: checkout, encoding: 'utf8' }).stdout.trim();
  if (git('rev-parse', 'HEAD') !== request.tested || git('rev-parse', 'HEAD^{tree}') !== request.tree) {
    throw Error('Module checkout differs from the requested merge commit or tree');
  }
  const version = JSON.parse(spawnSync('terraform', ['version', '-json'], { encoding: 'utf8' }).stdout);
  if (version.terraform_version !== request.terraform_version) throw Error('Terraform does not match the reviewed suite');
  const remote = request.repository_url + '.git';
  const raw = output + '.raw';
  const invoke = (file, args, env = process.env) => spawnSync(file, args, { cwd: checkout, env, stdio: 'inherit' }).status;
  const report = {
    id, parameters: scenario.parameters, candidate: request.candidate,
    producer: { ...request.workflow, job: scenario.job },
    checks: Object.fromEntries(keys.map(key => [key, scenario.required.includes(key) ? 'NOT_RUN' : 'NOT_APPLICABLE'])),
    cleanup: { status: 'UNKNOWN' },
  };

  if (id === 'contracts') {
    const commands = [
      ['fmt', '-check', '-recursive'], ['init', '-backend=false', '-input=false'],
      ['validate'], ['test', '-no-color'], ['-chdir=examples/complete', 'init', '-backend=false', '-input=false'],
      ['-chdir=examples/complete', 'validate'],
    ];
    const results = [];
    for (const args of commands) {
      const code = invoke('terraform', args);
      results.push({ args, code });
      if (code !== 0) break;
    }
    report.checks.contracts = results.length === commands.length && results.every(item => item.code === 0) ? 'PASS' : 'FAIL';
    report.cleanup.status = 'NOT_APPLICABLE';
    report.report_sha256 = sha256(JSON.stringify(results));
  } else {
    const fresh = id === 'fresh';
    const declared = [...request.forecast.breaking.individual, ...request.forecast.breaking.accumulated].length > 0;
    const args = fresh ? [request.candidate.ref, raw, remote] : [
      request.stable.tag, request.candidate.ref, request.forecast.combined.increment,
      String(declared), String(request.forecast.migration_doc_present), raw, remote,
    ];
    const code = invoke('bash', [join(__dirname, fresh ? 'run-day0.sh' : 'run-day2.sh'), ...args], {
      ...process.env, EXPECTED_CANDIDATE_COMMIT: request.candidate.commit, EXPECTED_STABLE_COMMIT: request.stable.commit,
      EXPECTED_STABLE_TREE: request.stable.tree,
    });
    const bytes = readFileSync(raw);
    const observation = JSON.parse(bytes);
    const entries = observation.scenarios;
    const expectedCandidate = { source: request.candidate.source, commit: request.candidate.commit, tree: request.candidate.tree };
    const expectedStable = { source: request.stable.source, commit: request.stable.commit, tree: request.stable.tree };
    const current = entries.filter(item => item.scenario !== 'breaking_migration');
    const downloads = entries.length === (fresh ? 2 : 5) &&
      entries.every(item => isDeepStrictEqual(item.downloaded, expectedCandidate)) &&
      (fresh || current.length === 4 && current.every(item => isDeepStrictEqual(item.stable_downloaded, expectedStable)));
    const pass = code === 0 && observation.result === 'PASS' && downloads;
    for (const key of scenario.required) report.checks[key] = pass ? 'PASS' : 'NOT_RUN';
    if (!pass) report.checks[fresh ? 'fresh_installation' : 'upgrade'] = 'FAIL';
    report.reason = observation.failure_reason;
    report.report_sha256 = sha256(bytes);
    report.downloaded = downloads ? { candidate: request.candidate, ...(fresh ? {} : { stable: request.stable }) } : {};
    if (observation.cleanup === 'FAIL') report.cleanup.status = 'FAILED';
    if (entries.length === (fresh ? 2 : 5) && entries.every(item => item.destroyed_cleanly) && observation.cleanup === 'PASS') {
      report.cleanup = { status: 'DESTROYED', remaining: 0, inventory_sha256: sha256(JSON.stringify(entries.map(item => [item.scenario, []]))) };
    }
    if (!fresh && pass) {
      const lineage = sha256(JSON.stringify(entries.map(item => item.state_lineage_sha256)));
      report.state_lineage = { before: lineage, after: lineage };
      report.critical_resources = entries.flatMap(item => [
        { address: item.scenario + '/module.cluster.terraform_data.cluster', before: item.cluster_resource_id_sha256, after: item.cluster_resource_id_sha256 },
        { address: item.scenario + '/terraform_data.data_integrity_marker', before: item.data_integrity_marker_sha256, after: item.data_integrity_marker_sha256 },
      ]);
      report.plan = { before_apply: true, counts: observation.upgrade_impact,
        sha256: sha256(JSON.stringify(entries.map(item => item.plan_sha256))) };
    }
  }
  writeFileSync(output, JSON.stringify([report]));
  if (scenario.required.some(key => report.checks[key] !== 'PASS')) process.exitCode = 1;
}

try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
