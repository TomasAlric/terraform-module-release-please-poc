# Preview, concorrência e candidatas

O comentário do PR mostra a versão estável da baseline, o impacto individual, o incremento acumulado na branch e a versão prevista para a combinação. Um PR `docs:` pode mostrar `NONE` individual e `MINOR` acumulado. O comentário inclui as quebras, o head, a base, o merge testado e a árvore, além do estado do gate e dos links de execução.

Eventos de abertura, alteração de título ou corpo e atualização do head recalculam o PR. Push da branch alvo e conclusão da publicação atualizam os comentários dos PRs abertos. A conta de Actions mantém o comentário identificado pelo mesmo marcador. Essa atualização trabalha com dados e objetos Git. Quando a branch base avança, o gate estrito exige que o PR inclua a base nova e a evidência anterior perde validade. Atualize a branch pelo fluxo habitual do time.

A referência candidata incorpora head, base e SHA testado. Ela aponta ao head se a árvore for idêntica à do merge testado ou ao merge sintético se houver diferença. Uma nova base pode gerar uma nova referência sem modificar a anterior. Incrementos usam tag SemVer RC e uma GitHub prerelease com `make_latest: false`. Para `NONE`, o kit usa a referência isolada `candidate/pr-<número>/...`.

A janela S9 existe entre editar metadados e o GitHub registrar o novo check. O evento `edited` agenda nova certificação, o agregador lê os metadados atuais e a publicação compara novamente título e corpo com o digest da proposta. Após editar um Release PR, aguarde a certificação da edição antes de integrar. As verificações são feitas em etapas separadas e a corrida pode existir durante o processamento dos eventos.
