// Hosted entry points. Privileged callers check out trusted tools and pass Git data as input.
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { contextAt, metadata, requireThat, loadEvent, SHA, command } = require('./context.cjs');
const { buildRequest, fetchSynthetic, strictHead, sameRepoPr, cliOutput, forecast } = require('./preview.cjs');
const { resolveStableBaseline } = require('./baseline.cjs');
const { createCandidateRef, remoteCandidate } = require('./rc.cjs');
const { readCandidateIntake } = require('./candidate-intake.cjs');
const { render, upsert } = require('./comment.cjs');
const { verifiedEvidence } = require('./publication.cjs');
const { parseConventionalCommits } = require('release-please/build/src/commit');
const { logger } = require('./engine.cjs');

const runLink = run => ({ run_id: run.id, attempt: run.run_attempt });
const nonWriting = ctx => ctx.config.mode === 'preview';
const conventionalTypes = new Set(['fix', 'feat', 'perf', 'docs', 'test', 'chore', 'refactor', 'ci']);

function checkTitle(pr) {
  const commits = parseConventionalCommits([{ sha: pr.head.sha, message: pr.title, files: [] }], logger);
  requireThat(commits.length === 1 && conventionalTypes.has(commits[0].type), 'PR title must follow the Conventional Commits policy');
}

function latestRun(ctx, pr) {
  return ctx.repoApi('actions/workflows/' + ctx.config.ci.workflow_id +
    '/runs?head_sha=' + pr.head.sha + '&event=pull_request&per_page=1').workflow_runs[0];
}

function livePr(ctx, input) {
  const number = Number(input);
  requireThat(Number.isSafeInteger(number) && number > 0, 'A pull request number is required');
  const pr = ctx.repoApi('pulls/' + number);
  return pr.state === 'open' && sameRepoPr(ctx, pr) ? pr : null;
}

function unchanged(ctx, pr, base) {
  const current = livePr(ctx, pr.number);
  return current && current.head.sha === pr.head.sha && metadata(current) === metadata(pr) &&
    ctx.git('ls-remote', 'origin', ctx.branchRef).split(/\s+/)[0] === base;
}

async function refresh(ctx, pr, base, eventRun) {
  let request, state, reason, evidence;
  try {
    ctx.git('fetch', '--quiet', '--no-tags', 'origin', pr.head.sha);
    const tested = await fetchSynthetic(ctx, pr, base, null, 3).catch(() => null);
    request = await buildRequest(ctx, pr, base, tested);
    requireThat(unchanged(ctx, pr, base), 'Pull request or target branch changed while refreshing');
    if (!strictHead(ctx, pr.head.sha, base)) {
      state = 'INVALIDADA';
      reason = 'A branch alvo avançou. Atualize o PR pelo fluxo protegido e execute a certificação sobre a nova revisão.';
    } else if (!tested) {
      state = 'PENDENTE';
      reason = 'O GitHub ainda não disponibilizou um merge de teste para estas revisões.';
    } else if (nonWriting(ctx)) {
      state = 'PENDENTE';
      reason = 'A instalação está em modo ' + ctx.config.mode + '.';
    } else {
      const run = latestRun(ctx, pr);
      evidence = run && runLink(run);
      if (run && run.status === 'completed') {
        state = 'INVALIDADA';
        reason = 'A execução anterior não certifica os metadados, a base e a tentativa atuais.';
        if (!eventRun || (eventRun.id === run.id && eventRun.run_attempt === run.run_attempt)) {
          if (run.conclusion === 'success') {
            try {
              evidence = verifiedEvidence(ctx, pr, request, [run.id, run.run_attempt]);
              state = 'APROVADA';
              reason = '';
            } catch (error) {
              console.error('Evidence unavailable for PR #' + pr.number, error.message);
            }
          } else {
            state = 'REPROVADA';
            reason = 'Resultado da execução: ' + run.conclusion + '. Confira os jobs para identificar o teste ou a evidência ausente.';
          }
        }
      } else {
        state = 'PENDENTE';
        reason = 'Aguardando certificação integral para esta revisão e metadados.';
      }
    }
  } catch (error) {
    state = 'INVALIDADA';
    reason = 'A certificação precisa de uma revisão de merge e uma baseline publicável. ' + error.message;
  }
  if (unchanged(ctx, pr, base)) upsert(ctx, pr, render(ctx, request, state, reason, evidence), false);
}

async function prepareRefFromCI(ctx, event, base) {
  requireThat(!nonWriting(ctx), 'Preview mode cannot materialize a candidate');
  const { pr, metadataDigest, run } = readCandidateIntake(ctx, event, base);
  checkTitle(pr);
  ctx.git('fetch', '--quiet', '--no-tags', 'origin', pr.head.sha);
  requireThat(strictHead(ctx, pr.head.sha, base), 'The candidate must include the protected base');
  const tested = await fetchSynthetic(ctx, pr, base);
  const request = await buildRequest(ctx, pr, base, tested);
  const current = readCandidateIntake(ctx, event, base);
  requireThat(current.metadataDigest === metadataDigest &&
    (await fetchSynthetic(ctx, current.pr, base, null, 1)) === tested &&
    unchanged(ctx, pr, base), 'The candidate snapshot changed during intake');

  // Only transport the immutable reference. The release publication workflow owns releases.
  const ref = createCandidateRef(ctx, request);
  console.log('Verified candidate for PR #' + pr.number + ' · ' + ref + ' · ' + request.tree);
  if (unchanged(ctx, pr, base)) {
    upsert(ctx, pr, render(ctx, request, 'PENDENTE',
      'Candidata disponível. Aguardando o resultado da certificação.', runLink(run)));
  }
}

async function prepare(ctx, event) {
  requireThat(ctx.env.GITHUB_EVENT_NAME === 'pull_request', 'Certification preparation requires pull_request');
  const pr = livePr(ctx, event.pull_request.number);
  const base = ctx.fetchBranch();
  requireThat(pr && metadata(pr) === metadata(event.pull_request) && pr.head.sha === event.pull_request.head.sha &&
    base === ctx.env.TRUSTED_BASE, 'Base, head or metadata requires a new certification');
  ctx.git('fetch', '--quiet', '--no-tags', 'origin', pr.head.sha);
  requireThat(strictHead(ctx, pr.head.sha, base), 'The candidate must include the protected base');
  checkTitle(pr);
  const tested = await fetchSynthetic(ctx, pr, base, ctx.env.GITHUB_SHA);
  const request = await buildRequest(ctx, pr, base, tested);
  requireThat(!nonWriting(ctx), 'Enable certify mode after reviewing the read-only preview');
  let found = false;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const current = remoteCandidate(ctx, request.candidate);
    if (current) {
      requireThat(current === request.candidate.commit, 'Remote candidate points to different content');
      found = true;
      break;
    }
    await delay(3000);
  }
  requireThat(found && unchanged(ctx, pr, base), 'Candidate unavailable or PR snapshot changed');
  cliOutput({ request, terraform_version: request.terraform_version });
}

async function gate(ctx, event) {
  const pr = livePr(ctx, event.pull_request.number);
  const base = ctx.fetchBranch();
  const request = JSON.parse(ctx.env.REQUEST || 'null');
  if (request) {
    if (pr) ctx.git('fetch', '--quiet', '--no-tags', 'origin', pr.head.sha);
    requireThat(pr && base === ctx.env.TRUSTED_BASE && strictHead(ctx, pr.head.sha, base) &&
      (await fetchSynthetic(ctx, pr, base, ctx.env.GITHUB_SHA)) === request.tested, 'Tested PR revision is obsolete');
    checkTitle(pr);
    const expected = await buildRequest(ctx, pr, base, request.tested);
    requireThat(require('node:util').isDeepStrictEqual(request, expected) &&
      remoteCandidate(ctx, request.candidate) === request.candidate.commit && unchanged(ctx, pr, base),
    'Candidate metadata, tree, policy or evidence is obsolete');
  }
  const name = ctx.config.ci.artifact_prefix + '-' + ctx.env.GITHUB_RUN_ID + '-' + ctx.env.GITHUB_RUN_ATTEMPT;
  const path = join(process.env.RUNNER_TEMP, 'gate-report.json');
  const input = join(process.env.RUNNER_TEMP, 'gate-input.json');
  writeFileSync(input, JSON.stringify({ request, results: JSON.parse(ctx.env.CERTIFICATION_RESULTS) }));
  cliOutput({ name, path });
  const result = command('python3', [join(__dirname, '../certification/aggregate-gate.py'), input, path, name]);
  process.stdout.write(result);
}

async function main() {
  const ctx = contextAt();
  const operation = process.argv[2];
  const event = operation === 'preview' ? null : loadEvent();
  if (operation === 'prepare') return prepare(ctx, event);
  if (operation === 'gate') return gate(ctx, event);
  const base = ctx.fetchBranch();
  requireThat(base === ctx.env.TRUSTED_BASE, 'Protected checkout does not match current target branch');
  if (operation === 'preview') {
    const stable = resolveStableBaseline(ctx, base);
    const { pending } = await forecast(ctx, base, stable);
    console.log(JSON.stringify({ stable, next: pending?.tag || null, title: pending?.proposal.title.toString() || null,
      notes: pending?.proposal.body.toString() || null }, null, 2));
    return;
  }
  if (operation === 'prepare-ref') return prepareRefFromCI(ctx, event, base);
  if (operation === 'refresh-open') {
    requireThat(ctx.env.GITHUB_REF === ctx.branchRef && ['push', 'workflow_run', 'workflow_dispatch'].includes(ctx.env.GITHUB_EVENT_NAME),
      'Refresh requires the protected target branch');
    for (const page of ctx.repoApi('pulls?state=open&base=' + encodeURIComponent(ctx.branch) + '&per_page=100', { paginate: true })) {
      for (const pr of page) {
        if (sameRepoPr(ctx, pr)) await refresh(ctx, pr, base, null);
      }
    }
    return;
  }
  if (operation === 'report') {
    const run = event.workflow_run;
    requireThat(ctx.env.GITHUB_EVENT_NAME === 'workflow_run' && run.event === 'pull_request' &&
      run.workflow_id === ctx.config.ci.workflow_id && run.path.split('@')[0] === ctx.config.ci.path &&
      run.head_repository.full_name === ctx.repository && SHA.test(run.head_sha), 'Unexpected completed certification origin');
    const pages = ctx.repoApi('pulls?state=open&base=' + encodeURIComponent(ctx.branch) +
      '&head=' + encodeURIComponent(ctx.repository.split('/')[0] + ':' + run.head_branch) +
      '&per_page=100', { paginate: true });
    for (const item of pages.flat()) {
      if (sameRepoPr(ctx, item) && item.head.sha === run.head_sha) {
        const current = latestRun(ctx, item);
        if (current?.id === run.id && current?.run_attempt === run.run_attempt) await refresh(ctx, item, base, run);
      }
    }
    return;
  }
  throw Error('Unknown workflow operation');
}

module.exports = { prepareRefFromCI };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
