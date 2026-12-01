# Arquitetura e responsabilidades

O repositório de cada módulo mantém o código Terraform, a branch de release, o manifest, o changelog, os PRs, as tags, as GitHub Releases, as evidências e o Environment `release`. O comitê usa o fluxo protegido do próprio módulo.

| Componente | Origem e responsabilidade |
| --- | --- |
| Ferramentas do kit | `kit/release`, `kit/certification` e `kit/adapters`. Os callers remotos carregam o código por SHA. O módulo de referência lê o kit da base protegida. |
| Ferramentas de PR | `candidate.yml` trabalha em `pull_request_target` e recebe a proposta por API e objetos Git. O comentário de conclusão usa `workflow_run` e confere a origem da execução. |
| Árvore testada | `ci.yml` prepara um contrato a partir da base, do head e do merge sintético. Os jobs de teste podem executar Terraform no candidato, com seus próprios limites de credenciais. |
| Gate | `Terraform certification` usa ferramentas da base ou da revisão central fixa. Reconsulta a proposta e registra o digest do relatório no log do próprio job. |
| Autorização | O reusable `terraform-release.yml` lê a prova do job e o artefato pelo ID. Reconstrói a árvore esperada com Release Please, confere o squash e passa a proposta exata ao writer. |
| Writer | O job declara `environment: release` no reusable. Lê a proposta pelo ID do artefato e confirma seu digest. O PAT só é entregue às etapas confiáveis de autenticação e escrita. |
| Referência | Os arquivos Terraform na raiz, `tests/`, `examples/`, `validation/reference/` e o manifest da raiz sustentam a regressão deste repositório. |
| Histórico | O [inventário de referência](evidence/reference-release-inventory.json) e [registros históricos](validation-report.md#histórico) preservam a origem dos resultados. |

O encadeamento mantém o checkout do kit, o checkout do módulo e os arquivos de evidência separados. Um adaptador corporativo pode chamar um reusable existente no módulo, usando a identidade efetiva que o GitHub atribui ao job. Quando já existe execução externa, preserve o mecanismo corporativo e faça o adaptador validar o run remoto antes de emitir o relatório no job do módulo.

O Release Please trata a configuração do pacote e a série de commits. Preview e reconciliação usam a mesma configuração e o mesmo caminho de `Manifest.buildPullRequests()`. A data do cabeçalho do changelog vem do commit da base em UTC. A árvore da proposta inclui somente os arquivos de release declarados na política do módulo.

O verificador exige o mesmo branch de destino, workflow ID, arquivo, tentativa, jobs, check e integração de Actions. O writer cria ou recupera exatamente a release vinculada ao digest SHA-256 da proposta.
