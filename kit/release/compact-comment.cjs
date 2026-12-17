// Opt-in presentation for the central kit. Only the existing verifier can supply approval.
const { isDeepStrictEqual } = require('node:util');
const { upsert } = require('./comment.cjs');

const MARKER = '<!-- release-impact-certification-marker:v2 -->';
const STATES = {
  PENDENTE: '⏳ Pendente',
  APROVADA: '✅ Aprovada',
  REPROVADA: '❌ Reprovada',
  INVALIDADA: '⚠️ Invalidada · requer nova certificação',
  CANCELADA: '⏹ Cancelada',
  SEM_RESULTADO: '⚪ Sem resultado verificável',
};
const CHECKS = {
  contracts: 'Contratos Terraform',
  fresh_installation: 'Greenfield · instalação',
  upgrade: 'Brownfield · upgrade',
  idempotency: 'Idempotência',
  cleanup: 'Cleanup',
  plan_policy: 'Política do plano',
  critical_preservation: 'Preservação de recursos críticos',
  runtime: 'Runtime',
};
const LABELS = {
  PASS: '✅ Passou', FAIL: '❌ Falhou', NOT_APPLICABLE: 'Não se aplica',
  NOT_RUN: 'Não executado', UNKNOWN: 'Sem resultado',
  DESTROYED: '✅ Concluído', RETAINED: '⚠️ Retido', FAILED: '❌ Falhou',
};
const MAIN_ROWS = ['contracts', 'fresh_installation', 'upgrade', 'idempotency', 'cleanup'];
const validId = id => Number.isSafeInteger(id) && id > 0;
const sha = value => /^[0-9a-f]{40}$/.test(value);
const digest = value => /^[a-f0-9]{64}$/.test(value);
const escape = value => String(value).replace(/[^a-zA-Z0-9./_-]/g, c => '&#' + c.charCodeAt(0) + ';');

function version(request) {
  const { stable, forecast, release_pr } = request;
  const { individual, accumulated, combined, breaking } = forecast;
  const prediction = combined.increment === 'NONE'
    ? 'NONE · nenhuma nova versão prevista'
    : 'previsão ' + escape(combined.tag) + ' · ' + escape(combined.increment);
  const lines = ['**' + escape(stable.tag) + ' → ' + prediction + '**'];
  if (release_pr) lines.push('Release PR · certificação do conteúdo acumulado');
  else if (individual.increment !== combined.increment || accumulated.increment !== 'NONE') {
    lines.push('Neste PR **' + escape(individual.increment) + '** · Acumulado na base **' +
      escape(accumulated.increment) + '**');
  }
  if (breaking.individual.length || breaking.accumulated.length) {
    const sources = [];
    if (breaking.individual.length) sources.push('neste PR');
    if (breaking.accumulated.length) sources.push('na base');
    lines.push('⚠️ Mudança incompatível declarada ' + sources.join(' e ') + '.');
  }
  return lines;
}

function checkRows(request, scenarios) {
  const rows = {};
  for (const key of Object.keys(CHECKS)) {
    const cases = request.matrix.filter(entry => key === 'cleanup'
      ? entry.parameters.provisions !== false : entry.required.includes(key));
    if (!cases.length) continue;
    const statuses = cases.map(entry => {
      const matches = scenarios.filter(item => item?.id === entry.id);
      if (matches.length !== 1) return 'UNKNOWN';
      const item = matches[0];
      if (key !== 'cleanup') {
        const state = item.checks?.[key];
        return ['PASS', 'FAIL', 'NOT_APPLICABLE', 'NOT_RUN'].includes(state) ? state : 'UNKNOWN';
      }
      const cleanup = item.cleanup;
      if (cleanup?.status === 'DESTROYED') {
        return cleanup.remaining === 0 && digest(cleanup.inventory_sha256) ? 'DESTROYED' : 'UNKNOWN';
      }
      if (cleanup?.status === 'RETAINED') {
        return request.allow_retention === true && !request.release_pr && entry.parameters.keep_cluster === true &&
          digest(cleanup.inventory_sha256) && cleanup.janitor_reference && cleanup.authorization &&
          cleanup.authorization === entry.parameters.retention_authorization ? 'RETAINED' : 'FAILED';
      }
      return ['FAILED', 'NOT_APPLICABLE'].includes(cleanup?.status) ? cleanup.status : 'UNKNOWN';
    });
    const pass = key === 'cleanup' ? 'DESTROYED' : 'PASS';
    const problems = statuses.filter(state => state !== pass);
    rows[key] = problems.length ? [...new Set(problems)] : [pass];
  }
  return rows;
}

function impact(request, result) {
  const cases = request.matrix.filter(item => item.required.includes('plan_policy'));
  const counts = result.upgrade_impact;
  const keys = ['create', 'update', 'replace', 'delete'];
  // The aggregate gate initializes absent counts to zero, including incomplete runs.
  if (!cases.length || !counts) return null;
  const plans = cases.map(entry => result.scenarios.find(item => item?.id === entry.id)?.plan?.counts);
  for (const key of keys) {
    if (plans.some(plan => !Number.isSafeInteger(plan?.[key]) || plan[key] < 0) ||
        plans.reduce((sum, plan) => sum + plan[key], 0) !== counts[key]) return null;
  }
  const { create, update, replace, delete: remove } = counts;
  const summary = ['+' + create + ' criar', '~' + update + ' atualizar',
    replace + ' substituir', '−' + remove + ' excluir'];
  return '**Impacto agregado dos planos** · ' + summary.join(' · ');
}

function compose(ctx, request, state, result, run) {
  const lines = [MARKER, '## Release & Certification', ''];
  const details = [];
  const links = [];
  if (request) {
    lines.push(...version(request));
    const { candidate, head, base, tested, tree, metadata_digest, stable } = request;
    const identity = [head, base, tested, metadata_digest, stable.commit];
    if (identity.every(item => /^[0-9a-f]{40}$|^[0-9a-f]{64}$/.test(item))) {
      details.push('<!-- snapshot ' + identity.join(' ') + ' -->');
    }
    for (const [label, value] of [['Head', head], ['Base', base], ['Merge de teste', tested],
      ['Árvore', tree], ['Estável', stable.commit], ['Candidato', candidate.commit]]) {
      if (sha(value)) details.push('- ' + label + ' `' + value + '`');
    }
    if (candidate.ref) details.push('- Referência ' + escape(candidate.ref));
    if (sha(candidate.commit) && state !== 'INVALIDADA') {
      links.push('[Candidato](' + ctx.url + '/tree/' + candidate.commit + ')');
    }
  }
  lines.push('', '**Certificação** · ' + STATES[state]);
  if (request && result) {
    const rows = checkRows(request, result.scenarios);
    const summary = impact(request, result);
    if (summary && (result.upgrade_impact.replace || result.upgrade_impact.delete)) rows.plan_policy = ['FAIL'];
    lines.push('', '| Validação | Resultado |', '| --- | --- |');
    for (const [key, statuses] of Object.entries(rows)) {
      const value = statuses.map(status => LABELS[status]).join(' · ');
      if (MAIN_ROWS.includes(key) || statuses[0] !== 'PASS') {
        lines.push('| ' + CHECKS[key] + ' | ' + value + ' |');
      } else details.push('- ' + CHECKS[key] + ' · ' + value);
    }
    if (summary) lines.push('', summary);
  } else if (state === 'REPROVADA' || state === 'SEM_RESULTADO') {
    const required = request?.matrix?.flatMap(entry => entry.required) || [];
    const missing = ['plan_policy', 'critical_preservation', 'runtime'].filter(key => required.includes(key));
    if (missing.length) lines.push('', 'Sem confirmação · ' + missing.map(key => CHECKS[key]).join(' · '));
    if (run) lines.push('', 'Consulte os jobs para identificar a etapa e o impacto.');
  }
  if (validId(run?.id) && validId(run.run_attempt)) {
    const url = ctx.url + '/actions/runs/' + run.id;
    links.unshift('[Execução do CI · tentativa ' + run.run_attempt + '](' + url + '/attempts/' + run.run_attempt + ')');
    if (validId(result?.artifact?.id)) {
      details.push('- [Evidência da certificação](' + url + '/artifacts/' + result.artifact.id + ')');
    }
  }
  if (links.length) lines.push('', links.join(' · '));
  if (details.length) lines.push('', '<details>', '<summary>Detalhes da versão e da certificação</summary>',
    '', ...details, '', '</details>');
  return lines.join('\n');
}

// The status-only path cannot publish a green result or expose an unverified artifact.
function render(ctx, request, state) {
  const status = Object.hasOwn(STATES, state) && state !== 'APROVADA' ? state : 'SEM_RESULTADO';
  return compose(ctx, request, status);
}

// For a job summary next to a failed gate. Failed reports lack the verifier's success digest.
function failureSummary(ctx, request, report) {
  if (report.result !== 'FAIL' || !isDeepStrictEqual(request, report.request) || !Array.isArray(report.scenarios)) {
    return render(ctx, request, 'SEM_RESULTADO');
  }
  return compose(ctx, request, 'REPROVADA', report);
}

// Call after the protected writer's existing head/base, merge and release proposal checks.
function renderForRun(ctx, pr, request, run) {
  const { metadata } = require('./context.cjs');
  const { sameRepoPr } = require('./preview.cjs');
  if (!sameRepoPr(ctx, pr) || pr.state !== 'open' || request.pr_number !== pr.number ||
      request.repository !== ctx.repository || request.head !== pr.head.sha || request.base !== pr.base.sha ||
      request.metadata_digest !== metadata(pr)) return render(ctx, null, 'INVALIDADA');
  if (!run) return render(ctx, request, 'SEM_RESULTADO');
  if (!validId(run.id) || !validId(run.run_attempt) || run.event !== 'pull_request' ||
      run.workflow_id !== ctx.config.ci.workflow_id || run.path?.split('@')[0] !== ctx.config.ci.path ||
      run.head_sha !== pr.head.sha || run.head_branch !== pr.head.ref ||
      run.repository?.full_name !== ctx.repository || run.head_repository?.full_name !== ctx.repository ||
      (run.pull_requests?.length && !run.pull_requests.some(item => item.number === pr.number))) {
    return render(ctx, request, 'INVALIDADA');
  }
  function currentAttempt() {
    const latest = ctx.repoApi('actions/workflows/' + run.workflow_id + '/runs?head_sha=' + request.head +
      '&event=pull_request&per_page=1').workflow_runs[0];
    return latest?.id === run.id && latest.run_attempt === run.run_attempt &&
      latest.status === run.status && latest.conclusion === run.conclusion;
  }
  if (!currentAttempt()) return render(ctx, request, 'INVALIDADA');
  if (run.status !== 'completed') return compose(ctx, request, 'PENDENTE', null, run);
  if (run.conclusion !== 'success') {
    const status = { cancelled: 'CANCELADA', failure: 'REPROVADA', timed_out: 'REPROVADA' };
    return compose(ctx, request, Object.hasOwn(status, run.conclusion) ? status[run.conclusion] : 'SEM_RESULTADO', null, run);
  }
  let evidence;
  try {
    evidence = require('./publication.cjs').verifiedEvidence(ctx, pr, request, [run.id, run.run_attempt]);
  } catch {
    return render(ctx, request, 'INVALIDADA');
  }
  if (evidence?.run_id !== run.id || evidence.attempt !== run.run_attempt ||
      !validId(evidence.artifact?.id) || !digest(evidence.artifact?.report_sha256) ||
      !Array.isArray(evidence.scenarios)) return render(ctx, request, 'SEM_RESULTADO');
  const rows = checkRows(request, evidence.scenarios);
  if (!Object.keys(rows).length || Object.entries(rows).some(([key, statuses]) => statuses.some(status =>
    key === 'cleanup' ? !['DESTROYED', 'RETAINED'].includes(status) : status !== 'PASS')) ||
      (rows.plan_policy && (!impact(request, evidence) || evidence.upgrade_impact.replace || evidence.upgrade_impact.delete))) {
    return render(ctx, request, 'SEM_RESULTADO');
  }
  if (!currentAttempt()) return render(ctx, request, 'INVALIDADA');
  return compose(ctx, request, 'APROVADA', evidence, run);
}

module.exports = { render, renderForRun, failureSummary, upsert };
