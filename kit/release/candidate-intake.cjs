// Only the protected workflow reads the upstream run. The run supplies no executable inputs.
const { metadata, requireThat, SHA } = require('./context.cjs');
const { sameRepoPr } = require('./preview.cjs');

function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function readCandidateIntake(ctx, event, base) {
  const env = ctx.env;
  const eventRun = event.workflow_run;
  const repositoryId = Number(env.GITHUB_REPOSITORY_ID);
  requireThat(env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'workflow_run' &&
    env.GITHUB_REF === ctx.branchRef && event.action === 'in_progress' &&
    base === env.TRUSTED_BASE && positiveInteger(repositoryId) && event.repository?.id === repositoryId &&
    ctx.git('rev-parse', 'HEAD') === base,
  'Candidate intake requires the current protected workflow');
  const { workflow_id: workflow, path } = ctx.config.ci;
  requireThat(eventRun?.workflow_id === workflow && eventRun.event === 'pull_request' &&
    positiveInteger(eventRun.id) && positiveInteger(eventRun.run_attempt) && SHA.test(eventRun.head_sha),
  'Unexpected candidate intake event');

  // Re-read the current attempt from GitHub rather than trust outputs from PR jobs.
  const run = ctx.repoApi('actions/runs/' + eventRun.id);
  requireThat(run.id === eventRun.id && run.run_attempt === eventRun.run_attempt && run.status === 'in_progress' &&
    run.workflow_id === workflow && run.path?.split('@')[0] === path && run.event === 'pull_request' &&
    run.repository?.id === repositoryId && run.head_repository?.id === repositoryId &&
    run.head_sha === eventRun.head_sha && run.head_branch === eventRun.head_branch,
  'Candidate intake workflow, repository, head or attempt differs');
  const associated = run.pull_requests;
  requireThat(Array.isArray(associated) && associated.length === 1, 'Candidate intake requires one associated PR');
  const [snapshot] = associated;
  requireThat(positiveInteger(snapshot.number) && positiveInteger(snapshot.id) &&
    snapshot.base?.repo?.id === repositoryId && snapshot.head?.repo?.id === repositoryId &&
    snapshot.base.ref === ctx.branch && snapshot.base.sha === base &&
    snapshot.head.ref === run.head_branch && snapshot.head.sha === run.head_sha,
  'Candidate intake PR association differs from the protected base and head');

  const route = 'actions/workflows/' + workflow + '/runs?head_sha=' + run.head_sha + '&event=pull_request&per_page=1';
  const latest = ctx.repoApi(route).workflow_runs?.[0];
  requireThat(latest?.id === run.id && latest.run_attempt === run.run_attempt,
    'Candidate intake attempt has been superseded');

  const pr = ctx.repoApi('pulls/' + snapshot.number);
  requireThat(pr.id === snapshot.id && pr.number === snapshot.number && pr.state === 'open' &&
    pr.draft === false && sameRepoPr(ctx, pr) && pr.head.repo.id === repositoryId &&
    pr.base.repo.id === repositoryId && pr.base.sha === base &&
    pr.head.sha === snapshot.head.sha && pr.head.ref === snapshot.head.ref,
  'Candidate intake PR is no longer current or ready');

  return { pr, metadataDigest: metadata(pr), run };
}

module.exports = { readCandidateIntake };
