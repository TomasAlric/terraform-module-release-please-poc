# Release & Certification no PR

Compare [o comentário atual](compact-before.md) com [a apresentação compacta](compact-after.md). Os dois snapshots usam os mesmos dados simulados. Neste exemplo, um PATCH individual entra em uma base com MINOR pendente. A previsão combinada é MINOR. A aprovação vale para a árvore da tentativa identificada. A versão prevista só passa a ser estável após a publicação pelo fluxo existente.

## Leitura para o comitê

- A primeira linha mostra a estável e a previsão combinada do Release Please. `NONE` indica ausência de incremento. Quando há mudanças acumuladas, a linha seguinte separa o impacto do PR e o da base. A declaração de incompatibilidade recebe um aviso, sem repetir texto livre do PR.
- O Release PR exige a própria certificação da proposta acumulada. Uma aprovação de Feature PR não se transfere ao Release PR.
- Na aprovação, a tabela resume os checks obrigatórios da matriz e o cleanup. Política do plano, preservação crítica e runtime ficam nos detalhes quando passam. A matriz de referência não exige runtime. Retenção autorizada aparece como **Retido**, separada da destruição comprovada.
- O impacto soma as ações dos cenários de plano. Um mesmo endereço pode aparecer em vários cenários. A soma só aparece com contagens completas e consistentes. Os links identificam commit, tentativa e artefato quando disponíveis.

## Como integrar sob revisão

O [renderer](../kit/release/compact-comment.cjs) integra apenas a exportação central. A instalação ativa continua no [writer protegido](../kit/release/workflow.cjs). A política v4 fixa os arquivos dessa instalação. Ativar a apresentação exige revisar a integração na central, proteger o novo arquivo com os demais e fixar a revisão aprovada nos consumidores. O módulo de referência pode importar essa revisão compartilhada após adaptar o contrato de evidências. Evite duplicar o renderer no módulo ou inferir aprovação de trechos de um comentário antigo.

1. Dentro de `refresh`, conserve a reconstrução de `buildRequest`, a proposta Release Please, a base protegida, a validação do merge, o modo da instalação, as regras de criação da candidata e a correspondência do evento com a última tentativa. Conserve também a atualização de todos os PRs afetados pelo avanço da base.
2. Use `render(ctx, request, estado)` para pendência, invalidação e indisponibilidade. Essa chamada não aceita aprovação. No caminho já autorizado a consultar o CI, use `renderForRun(ctx, pr, request, run)`. O renderer consulta a tentativa mais recente, usa [verifiedEvidence](../kit/release/publication.cjs) e confere novamente a tentativa antes de exibir sucesso. O [verificador](../kit/release/verify.py) vincula jobs, check, artefato e digest à tentativa e à solicitação exata.
3. Revalide `unchanged` imediatamente antes de chamar `upsert(ctx, pr, body, allowCreate)`. É a [mesma função](../kit/release/comment.cjs) de paginação, autoria, marcador e atualização idempotente. Em caso de erro, priorize invalidar a apresentação obsoleta para a revisão ainda vigente. O comentário é informativo. A autorização de publicação continua independente dele.
4. Para reverter, selecione a apresentação original na revisão aprovada da central. O mesmo marcador permite atualizar o comentário existente.

### Evidência incompleta

Uma execução em andamento é pendente. Cancelamento tem estado próprio. Execução pulada ou ausente fica sem resultado verificável. Uma identidade obsoleta ou uma tentativa de sucesso que não passa pelo verificador invalida a certificação. Falhas do CI mostram reprovação, checks adicionais sem confirmação e link para os jobs. O writer não pode atribuir resultados individuais a partir de um artefato de falha sem a autenticação exigida.

O [gate](../kit/certification/aggregate-gate.py) emite o marcador de digest apenas em sucesso. Para diagnóstico dentro do job, `failureSummary(ctx, request, report)` aceita somente um relatório FAIL da mesma solicitação. Ali podem aparecer falhas específicas, checks não executados, não aplicáveis, substituições e cleanup malsucedido. Essa visualização serve ao summary local do job. Ela não conecta artefatos de falha ao writer privilegiado. Essa limitação permanece até existir uma fonte autenticada para diagnósticos de reprovação.

## Reprodução

Na raiz, execute `bash validation/check.sh` com Git, Node.js, npm, Python 3 e jq. A suíte usa o kit exportado. Os [testes brownfield](../kit/release/tests/brownfield.cjs) exercitam o motor real do Release Please, versão individual e combinada, dois PRs e atualização da base em Git local. Os [testes da apresentação](../kit/release/tests/compact-comment.cjs) executam o gate Python sobre dados sintéticos e simulam a API do GitHub e o retorno do verificador. Incluem troca de metadados no mesmo head, nova estável, reexecução, invalidação durante a consulta, evidência incompleta, falhas e autoria. A [suíte do verificador](../kit/release/tests/evidence.py) testa a fronteira de evidência separadamente. Esses testes não emitem um certificado operacional.

Após instalar as dependências de `kit/release`, execute `node kit/release/tests/compact-comment.cjs` para comparar os snapshots. Use `--update-snapshots` somente ao revisar uma mudança intencional de apresentação.
