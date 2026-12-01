# Adaptadores de certificação para EKS e ECS

Use o caller do módulo e os workflows corporativos existentes. O template contém `.release/adapters/eks.sh` e `.release/adapters/ecs.sh`. Cada script encaminha o pedido para um executor mantido no módulo. O gate considera apenas jobs e cenários declarados na política protegida.

| Adaptador | Seleção | Executor esperado | Integrações a mapear |
| --- | --- | --- | --- |
| EKS | `certification.adapter: eks` em `example-org/modules-eks` | `.release/tests/run-eks.sh` | Terraform Test, TaaC para criação e upgrade, checks de cluster/workloads e P4ALL quando aplicável, destroy-only e Janitor. |
| ECS | `certification.adapter: ecs` em `example-org/modules-ecs-cluster` | `.release/tests/run-ecs.sh` | Terraform Test, TaaC para cluster/serviço de teste, preservação de identidades e tarefas/serviços, P4ALL quando aplicável, destroy-only e Janitor. |

O template chama o adaptador no job `Corporate Terraform tests`. Para usar jobs ou reusables que já existem, passe o JSON de `needs.prepare-candidate.outputs.request` a esses jobs, exponha `reports` e use `needs.<id>.result` e `needs.<id>.outputs.reports` no mapa `CERTIFICATION_RESULTS.jobs` do gate. Atualize `certification.matrix[].job` com o nome retornado pela API de jobs. O mapeamento deve incluir a execução real. Se um contrato exige um dispatch já existente, o job do módulo verifica o repositório, workflow, revisão, tentativa, jobs e artefatos desse run antes de traduzir os resultados. O runner do módulo continua responsável por registrar a evidência verificada e seu vínculo ao pedido.

```bash
bash ".release/adapters/$ADAPTER.sh" "$KIT_DIR" "$RUNNER_TEMP/request.json" cluster "$RUNNER_TEMP/report.json"
# Interface chamada pelo script acima
.release/tests/run-eks.sh "$RUNNER_TEMP/request.json" cluster "$RUNNER_TEMP/report.json"
```

## Pedido do CI

`request.json` segue schema 1 e vincula `repository`, `branch`, `pr_number`, `release_pr`, `head`, `base`, `tested`, `tree` e `metadata_digest`. `stable` e `candidate` têm fonte Git remota, tag ou ref, commit e árvore. `forecast` contém os três impactos e quebras. `revisions` registra kit, política, blob de CI_POLICY e suíte. O job recebe Terraform, adaptador, parâmetros da matriz, `workflow.id/run_id/attempt` e a política de retenção.

## Relatório do executor

O executor grava um array JSON com um objeto para cada cenário do job. Ele deve emitir os dados mesmo quando possível identificar falha em teste ou cleanup. O status do job e os resultados são obrigatórios. A ausência de executor ou evidência falha no gate.

| Campo | Conteúdo |
| --- | --- |
| `id`, `parameters`, `candidate` | ID da matriz, parâmetros efetivos e coordenadas pedidas da candidata. |
| `producer` | `id`, `run_id`, `attempt` do pedido, e `job` com o nome registrado pelo GitHub. |
| `checks` | Chaves `contracts`, `fresh_installation`, `upgrade`, `plan_policy`, `critical_preservation`, `idempotency`, `runtime`. Use `PASS`, `FAIL`, `NOT_RUN` ou `NOT_APPLICABLE`. Cada validação obrigatória precisa de `PASS`. |
| `downloaded` | Depois de verificar a origem instalada, associe `candidate` e, para upgrade, `stable` aos objetos exatos do pedido. Confira a fonte em `modules.json` e obtenha commit e árvore da cópia isolada. |
| `state_lineage` | `before` e `after` são SHA-256 do lineage real do mesmo state. Mantenha o diretório de consumidor e backend entre os dois estágios. |
| `critical_resources` | Lista de `address`, `before` e `after` com digests dos identificadores observados antes e depois. |
| `plan` | `sha256` do plano avaliado ou de um índice dos planos, `before_apply: true` quando verificado e `counts` com create, update, replace e delete. Analise o mesmo plan que vai a apply. |
| `cleanup` | `DESTROYED` com `remaining: 0` e `inventory_sha256` observado, `FAILED`, `UNKNOWN`, `NOT_APPLICABLE` para jobs sem provisionamento ou `RETAINED` quando aprovado. |
| `report_sha256` | Digest do relatório de execução. Guarde o relatório e acompanhe seus logs/artefatos pelos IDs do job. Evite exportar state, planos brutos com segredos e credenciais. |

Faça a instalação limpa com os inputs reais do módulo. No upgrade, instale a baseline pelo Git, verifique `source`, commit e árvore, preserve o estado do consumidor e mude somente a dependência para a candidata. Adapte os assertions de runtime existentes e confirme idempotência por novo plan. Use `kit/certification/analyze-plan.py` para classificar ações do plan, incluindo os endereços críticos. Rode destroy-only ou o caminho equivalente da suíte. Use o inventário existente e o resultado de Janitor para confirmar o cleanup.

Para keep-cluster, declare `allow_retention: true` na base protegida, `keep_cluster: true` e `retention_authorization` nos parâmetros revisados do cenário. Emita `authorization` com esse mesmo valor, `janitor_reference` e `inventory_sha256`. Retenção autorizada pode passar em PRs de mudança. O Release PR continua exigindo destruição nas verificações que provisionam recursos. Uma execução com cleanup desconhecido precisa permanecer com `UNKNOWN` até haver observação verificável.

A validação do kit usa um módulo `terraform_data`. A homologação EKS/ECS começa quando o módulo de destino executar esses cenários pelos workflows e credenciais que já utiliza.
