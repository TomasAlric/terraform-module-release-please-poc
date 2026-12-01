const MARKER = '<!-- release-impact-certification-marker:v2 -->';

function safe(text) {
  return String(text).replace(/[\r\n]+/g, ' ').replace(/[&<>"'\x60()[\]@]/g, c => '&#' + c.charCodeAt(0) + ';').slice(0, 350);
}
const value = item => item.increment + (item.tag ? ' (' + item.tag + ')' : '');

function render(ctx, request, state, reason, evidence) {
  const lines = [MARKER, '## Impacto de versão e certificação'];
  if (request) {
    const { candidate, forecast, stable } = request;
    lines.push(
      '<!-- snapshot ' + [request.head, request.base, request.tested, request.metadata_digest, stable.commit].join(' ') + ' -->',
      '',
      '- Versão estável atual: `' + stable.tag + '`',
      '- Impacto individual: ' + (request.release_pr ? 'Release PR acumulativo' : value(forecast.individual)),
      '- Acumulado em `' + ctx.branch + '`: ' + value(forecast.accumulated),
      '- Versão prevista com este PR: ' + value(forecast.combined),
      '- Mudanças incompatíveis: ' + ([
        ...forecast.breaking.individual.map(item => 'PR · ' + safe(item)),
        ...forecast.breaking.accumulated.map(item => ctx.branch + ' · ' + safe(item)),
      ].slice(0, 10).join(' / ') || 'Nenhuma declarada'),
      '- Candidato: ' + (candidate.ref ? '[`' + candidate.ref + '`](' + ctx.url + '/tree/' + candidate.ref + ')' : 'Aguardando revisão de merge'),
      '- Commit candidato: `' + (candidate.commit || 'pendente') + '`',
      '- Head: `' + request.head + '`',
      '- Base: `' + request.base + '`',
      '- Merge de teste: `' + (request.tested || 'pendente') + '`',
      '- Árvore: `' + (request.tree || 'pendente') + '`',
    );
  }
  lines.push('', '**Certificação: ' + state + '**');
  if (reason) lines.push('', safe(reason));
  if (evidence) {
    lines.push('', '[Execução ' + evidence.run_id + ', tentativa ' + evidence.attempt + '](' +
      ctx.url + '/actions/runs/' + evidence.run_id + ')');
    if (evidence.artifact) lines.push('[Evidência da certificação](' + ctx.url + '/actions/runs/' + evidence.run_id +
      '/artifacts/' + evidence.artifact.id + ')');
  }
  return lines.join('\n');
}

function upsert(ctx, pr, body, allowCreate = true) {
  const pages = ctx.repoApi('issues/' + pr.number + '/comments?per_page=100', { paginate: true });
  const current = pages.flat().filter(c => c.user?.id === ctx.config.ci.comment_author_id && c.body?.startsWith(MARKER));
  if (current.length > 1) throw Error('Multiple managed comments for PR #' + pr.number);
  if (current[0]) {
    if (current[0].body !== body) ctx.repoApi('issues/comments/' + current[0].id, { method: 'PATCH', data: { body } });
  } else if (allowCreate) {
    ctx.repoApi('issues/' + pr.number + '/comments', { method: 'POST', data: { body } });
  }
}

module.exports = { render, upsert };
