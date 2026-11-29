# Relatório Final de Fechamento — POC 01: Release Please Final Validation & Closure

Snapshot de 29/11/2026 UTC. Este documento registra o encerramento funcional da **POC 01 (Fases 1, 2 e 3 — H01 a H45 e F01 a F15)** no repositório autorizado [`TomasAlric/terraform-module-release-please-poc`](https://github.com/TomasAlric/terraform-module-release-please-poc), consolidando a migração e o isolamento do Fine-grained PAT (`RELEASE_PLEASE_TOKEN`) no GitHub Environment `release` (**S2**), a documentação dos requisitos de governança corporativa (**S7**), a validação da proteção final contra metadados obsoletos (**S9**), a reavaliação da separação de privilégios (**H42**), da recuperação de publicação parcial (**H43**) e da regressão histórica (**H45**), bem como o escopo transferido para a **POC 02** e a **POC 03**.

---

## 1. Resumo Executivo

- **Baseline encontrada no início do fechamento**:
  - `main`: `996ec44f521e0e275c894033e568f137743da421` (tree `e6f0f60ab8aa0fe748f669690dea85e82406862c`).
  - Última release estável: [`v7.2.1`](https://github.com/TomasAlric/terraform-module-release-please-poc/releases/tag/v7.2.1) (`082083dc6d66c6521d28e9f3e5c0df9308f8720d`, tree `192d4355f722292a23b07d2de74de35f36264306`, Política v3).
  - Inventário histórico: 9 releases estáveis (`v6.2.0` a `v7.2.1`), 10 GitHub pre-releases SemVer (`v*-rc.pr*`), 5 referências candidatas isoladas (`candidate/pr-*`), 2 rulesets ativos (`28132014` e `28132710`), 19 testes de contrato Terraform aprovados, Issue [#35](https://github.com/TomasAlric/terraform-module-release-please-poc/issues/35) aberta e 0 recursos AWS provisionados.
- **Alterações realizadas no fechamento**:
  1. **S2 (`VERIFIED`)**: O GitHub Environment `release` (`id: 28930717052`) foi configurado com deployment branch policy restrita exclusivamente à branch `main` (`branch_policy id: 68750081`, `custom_branch_policies: true`, `protected_branches: false`, `can_admins_bypass: false`, sem required reviewers e sem wait timer). O job `release` de [.github/workflows/release-please.yml](file:///Users/tomasalric/Desktop/terraform-module-release-please-poc/.github/workflows/release-please.yml) foi vinculado a `environment: release` via PR [#37](https://github.com/TomasAlric/terraform-module-release-please-poc/pull/37). Após homologação com a credencial fictícia `RELEASE_ENV_TEST_CANARY` (positiva na `main` e bloqueada em feature branch e em job sem Environment), o Repository Secret `RELEASE_PLEASE_TOKEN` e a credencial fictícia foram removidos, comprovando autenticação e reconciliação idempotente exclusivamente pelo Environment Secret ([run 46309962425](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46309962425)).
  2. **S7 (`DEFERRED_TO_CORPORATE_ADOPTION`)**: Documentados os requisitos corporativos de CODEOWNERS, `required_approving_review_count >= 1`, `require_code_owner_review: true` e proteção de tags estáveis `refs/tags/v*` sem modificar os rulesets `28132014` e `28132710` do repositório pessoal.
  3. **S9 (`PASS` na integridade da publicação final)**: Ampliada a suíte [scripts/release/tests/verify-snapshot.py](file:///Users/tomasalric/Desktop/terraform-module-release-please-poc/scripts/release/tests/verify-snapshot.py) para 16 cenários adversariais, comprovando que edições de título (`fix:` -> `feat:`, `feat:` -> `feat!:`), adição de `BREAKING CHANGE:` no corpo sem mudança de `head_sha` ou uso de `metadata_digest` obsoleto bloqueiam determinísticamente a autorização pré-publicação (`Certification denied: PR metadata changed`).
  4. **Regressão completa (`H45: PASS`)**: Revalidados os 19 testes Terraform, 10 casos SemVer, 9 cenários brownfield locais, 19 verificações de integridade de árvore/baseline, 7 cenários de fault injection de publicação, 16 replays negativos de verificação e a auditoria pós-publicação de todas as 9 releases estáveis (`v6.2.0` a `v7.2.1`), com preservação 100% do inventário histórico.
- **Vereditos Finais**:
  - **Veredito Funcional da POC 01**: **`PASS`** (Todos os objetivos funcionais do escopo da POC 01 concluídos, sem bloqueios remanescentes no repositório).
  - **Veredito de Homologação de Segurança da POC 01**: **`PASS` no escopo de código, workflows e isolamento do PAT em Environment (`S1`–`S6`, `S8`, `S9`, `F01`–`F06`)**; limites da restrição por branch e controles administrativos de múltiplos revisores registrados para o ambiente corporativo (`S7: DEFERRED_TO_CORPORATE_ADOPTION`).
  - **Veredito de Prontidão para Piloto Corporativo**: **`READY WITH PRE-REQUISITES`** (Pronto para iniciar a **POC 02 — Brownfield & Multi-PR Certification** no repositório futuro `abc-modules-ecs-cluster` e o piloto assistido mediante aplicação da checklist de governança corporativa `S7`).

---

## 2. Configuração Final do GitHub Environment `release` e Metadados dos Secrets (S2)

### 2.1 Configuração Verificada via API (`repos/TomasAlric/terraform-module-release-please-poc/environments/release`)

| Parâmetro | Valor Observado | Conformidade |
|---|---|---|
| `name` / `id` | `release` (`28930717052`) | **PASS** |
| `can_admins_bypass` | `false` | **PASS** |
| `protection_rules` | `[{"id": 74465430, "type": "branch_policy"}]` (sem `required_reviewers`, sem `wait_timer`) | **PASS** (Publicação automatizada preservada) |
| `deployment_branch_policy` | `{"protected_branches": false, "custom_branch_policies": true}` | **PASS** |
| `branch_policies` | `[{"id": 68750081, "name": "main", "type": "branch"}]` | **PASS** (Exclusivamente branch `main`; sem feature branches ou tags) |

### 2.2 Metadados dos Secrets (Sem Exposição de Valores)

1. **Durante o teste de isolamento com credencial fictícia (Etapa 7.3)**:
   - `environments/release/secrets` (`total_count: 2`):
     - `RELEASE_PLEASE_TOKEN` (`created_at: 2026-11-29T15:32:50Z`, `updated_at: 2026-11-29T15:32:50Z`)
     - `RELEASE_ENV_TEST_CANARY` (`created_at: 2026-11-29T15:39:15Z`, `updated_at: 2026-11-29T15:39:15Z`)
   - `actions/secrets` (Repository Secrets — antes da remoção autorizada):
     - `RELEASE_PLEASE_TOKEN` (`created_at: 2026-11-26T04:09:39Z`, `updated_at: 2026-11-26T04:09:39Z`)
2. **Estado final após remoção do Repository Secret e da credencial fictícia (Etapa 7.5)**:
   - `actions/secrets` (Repository Secrets):
     ```json
     {
       "total_count": 0,
       "secrets": []
     }
     ```
   - `environments/release/secrets` (Environment Secrets em `release`):
     ```json
     {
       "total_count": 1,
       "secrets": [
         {
           "name": "RELEASE_PLEASE_TOKEN",
           "created_at": "2026-11-29T15:32:50Z",
           "updated_at": "2026-11-29T15:32:50Z"
         }
       ]
     }
     ```

### 2.3 Resultados dos Testes Positivos e Negativos do Environment `release`

| Caso de Teste | Ambiente / Run | Resultado Observado | Classificação |
|---|---|---|---|
| **1. Feature branch não autorizada tentando usar `environment: release`** | Branch `poc/closure-s2-environment` (`e2a4635`), [run 46279798624](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46279798624), job `release` ([141399172126](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46279798624/job/141399172126)) | **Bloqueado pela plataforma antes de qualquer step (`steps: []`)** com anotação: `Branch "poc/closure-s2-environment" is not allowed to deploy to release due to environment protection rules.` | **PASS** (`F03`) |
| **2. Job sem `environment: release` (`authorize`) tentando ler `RELEASE_ENV_TEST_CANARY`** | [Run 46279798624](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46279798624) (job [141399151874](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46279798624/job/141399151874)) e [run 46280092354](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46280092354) na `main` (job [141400074389](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46280092354/job/141400074389)) | Variável `CANARY` vazia (`test -z "$CANARY"` aprovado com `success`), comprovando que jobs fora do Environment `release` não recebem secrets do Environment mesmo quando executados na `main`. | **PASS** (`F02`) |
| **3. Job `release` (`environment: release`) na `main` acessando `RELEASE_ENV_TEST_CANARY`** | `main` (`d3bbf9d`), [run 46280092354](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46280092354), job `release` ([141400168706](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46280092354/job/141400168706)), Deployment `8147409536` | Acesso autorizado à `main` sem aprovação manual; `CANARY: ***` presente e mascarado nos logs (`canary_present=true`); `RELEASE_PLEASE_TOKEN` autenticado (`id: 82914085`). | **PASS** (`F01`, `F02`, `F06`) |
| **4. Revalidação na `main` após remoção do Repository Secret `RELEASE_PLEASE_TOKEN` e do canary** | `main` (`d3bbf9d`), [run 46309962425](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46309962425), jobs `authorize` ([141493895787](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46309962425/job/141493895787)) e `release` ([141493952618](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46309962425/job/141493952618)) | Com `actions/secrets` vazio (`total_count: 0`), o job `release` autenticou exclusivamente via Environment Secret `RELEASE_PLEASE_TOKEN` no Environment `release` e executou a reconciliação idempotente com sucesso sem criar release desnecessária. | **PASS** (`F04`, `F05`, `F06`) |

### 2.4 Limites Técnicos da Proteção por GitHub Environment (Seção 7.4)

A migração do `RELEASE_PLEASE_TOKEN` para o Environment `release` restrito à branch `main` impede que jobs executados no contexto de feature branches (`push` ou `pull_request` em branches não autorizadas) acessem a credencial. Entretanto, para a adoção corporativa, devem ser considerados os seguintes limites arquiteturais da plataforma GitHub Actions:

1. **Restrição por branch vs. restrição por arquivo de workflow**: A regra de deployment do Environment valida a ref de execução (`refs/heads/main`), e não o caminho de um arquivo específico dentro de `.github/workflows/`. Qualquer workflow presente na branch `main` (incluindo workflows acionados por `pull_request_target` ou `workflow_run`, que executam no contexto de `refs/heads/main`) poderia solicitar `environment: release` caso sua definição na `main` fosse modificada para fazê-lo.
2. **Estado atual nos workflows da POC**: Na implementação homologada, apenas o job `release` de [.github/workflows/release-please.yml](file:///Users/tomasalric/Desktop/terraform-module-release-please-poc/.github/workflows/release-please.yml) declara `environment: release` (com guarda `if: github.ref == 'refs/heads/main' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')`). Os workflows [.github/workflows/candidate.yml](file:///Users/tomasalric/Desktop/terraform-module-release-please-poc/.github/workflows/candidate.yml) (`pull_request_target`), [.github/workflows/ci.yml](file:///Users/tomasalric/Desktop/terraform-module-release-please-poc/.github/workflows/ci.yml) (`pull_request`) e [.github/workflows/certification-comment.yml](file:///Users/tomasalric/Desktop/terraform-module-release-please-poc/.github/workflows/certification-comment.yml) (`workflow_run`) **não** utilizam o Environment `release` e **não** referenciam `RELEASE_PLEASE_TOKEN`.
3. **Complementaridade com CODEOWNERS e governança (`S7`)**: Como a proteção do Environment na `main` depende da integridade dos arquivos `.github/workflows/*.yml` e `scripts/release/*` na `main`, o isolamento por Environment **não substitui** a proteção de branch (`rulesets`) nem a revisão independente obrigatória (`CODEOWNERS`) sobre alterações nos workflows.

---

## 3. Resultados Consolidados de S2, S7, S9, H42, H43 e H45

### 3.1 Resultado de S2, S7 e S9

| Achado | Status Final | Justificativa e Evidência |
|---|---|---|
| **S2** · Isolamento do `RELEASE_PLEASE_TOKEN` em GitHub Environment restrito à `main` | **`VERIFIED`** | Environment `release` (`id: 28930717052`) configurado apenas para `main`; bloqueio de feature branch comprovado no [run 46279798624](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46279798624); Repository Secret removido (`total_count: 0`); autenticação e reconciliação validadas exclusivamente pelo Environment Secret no [run 46309962425](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46309962425). |
| **S7** · Governança corporativa (`CODEOWNERS`, aprovações independentes e proteção de tags estáveis) | **`DEFERRED_TO_CORPORATE_ADOPTION`** | Conforme decisão vinculante `D10`, os rulesets `28132014` e `28132710` e `.github/CODEOWNERS` do repositório pessoal foram preservados inalterados, e os requisitos corporativos (`require_code_owner_review: true`, `required_approving_review_count >= 1` e ruleset de imutabilidade para `refs/tags/v*`) estão documentados como pré-requisitos de adoção corporativa. |
| **S9** · Concorrência e alteração de metadados (`title`/`body`) sem mudança de `head_sha` | **`VERIFIED` (Publicação Final e Comentários) / `OPEN` (Janela residual em Feature PR — transferido para POC 02)** | 1. **Integridade da publicação final (`PASS` / `VERIFIED`)**: `verify.py` valida `metadata_digest == sha256(JSON.stringify([pr.title, pr.body]))` contra o registro `CERTIFICATION_EVIDENCE_JSON` do run de certificação. Os 16 casos de [scripts/release/tests/verify-snapshot.py](file:///Users/tomasalric/Desktop/terraform-module-release-please-poc/scripts/release/tests/verify-snapshot.py) comprovaram recusa determinística para escalonamento de título `fix:` -> `feat:`, `feat:` -> `feat!:`, injeção de `BREAKING CHANGE:` no corpo e digest obsoleto.<br>2. **Atualização dos comentários (`PASS` / `VERIFIED`)**: `candidate.yml` (`types: [edited]`) e `comment.cjs` recalculam a previsão e invalidam/atualizam o comentário persistente no mesmo `head_sha` (comprovado no PR #34, runs `46112057032` e `46112167235`).<br>3. **Janela residual no Feature PR (`DEFERRED_TO_NEXT_POC`)**: Como o required check do GitHub vincula-se ao `head_sha`, existe uma janela de segundos entre o clique em `Save` na edição de título/corpo de um Feature PR e o registro do novo check run `edited` em que o status anterior ainda aparece verde. No ambiente corporativo, a revisão humana dos CODEOWNERS e o uso do Release PR acumulativo impedem publicação indevida; o aprofundamento de múltiplos PRs e edição de metadados ocorrerá na **POC 02**. |

### 3.2 Resultado de H42 — Separação de Privilégios

| Camada / Escopo Avaliado | Verificação Realizada | Subresultado |
|---|---|---|
| **Inspeção de código e workflows** (`candidate.yml`, `ci.yml`, `certification-comment.yml`, `release-please.yml`) | `ci.yml` possui exclusivamente `permissions: contents: read` e `persist-credentials: false`; `candidate.yml` executa apenas código de `base.sha` sobre objetos Git; `certification-comment.yml` executa código da `main` em `workflow_run`; `authorize` em `release-please.yml` é somente leitura. | **`PASS`** |
| **Testes locais adversariais** (`verify-snapshot.py`, `integrity.cjs`, `recovery.cjs`) | 16 casos negativos em `verify-snapshot.py` (incluindo `unreviewed policy`, `marker outside gate`, `reused evidence` e escalonamento de metadados) recusaram autorização. | **`PASS`** |
| **Isolamento operacional do PAT no GitHub hospedado (`S2`)** | `RELEASE_PLEASE_TOKEN` isolado exclusivamente no Environment `release` restrito à `main`; bloqueio de feature branch ([run 46279798624](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46279798624)), ausência do secret no job `authorize` e operação pós-remoção do Repository Secret ([run 46309962425](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46309962425)). | **`PASS`** |
| **Governança corporativa externa (`S7`)** | Revisão independente obrigatória (`CODEOWNERS` com `required_approving_review_count >= 1`) para alterações em `.github/workflows/*` e `CI_POLICY`. | **`DEFERRED_TO_CORPORATE_ADOPTION`** |

- **Classificação consolidada de H42**: **`PASS` no isolamento técnico e operacional da POC 01** (com requisitos administrativos de múltiplos revisores classificados como `DEFERRED_TO_CORPORATE_ADOPTION`).

### 3.3 Resultado de H43 — Recuperação de Publicação Parcial

- **O que foi comprovado localmente (`PASS` em 7 cenários de fault injection)**:
  - [scripts/release/tests/recovery.cjs](file:///Users/tomasalric/Desktop/terraform-module-release-please-poc/scripts/release/tests/recovery.cjs) executa o publicador real [scripts/release/publication.cjs](file:///Users/tomasalric/Desktop/terraform-module-release-please-poc/scripts/release/publication.cjs) contra um repositório Git remoto `--bare` nos cenários `before-tag`, `after-tag` (tag criada, GitHub Release ausente), `after-release` (GitHub Release criada, certificado ausente), `upload-failed`, `upload-timeout`, `competing` (duas propostas concorrentes) e `different-commit` (tag preexistente em outro SHA), além de adulteração de bytes do certificado.
- **O que foi comprovado no GitHub hospedado (`PASS` na publicação v3 e reconciliação idempotente)**:
  - A publicação real da [`v7.2.1`](https://github.com/TomasAlric/terraform-module-release-please-poc/releases/tag/v7.2.1) ([run 46111816814](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46111816814)) gravou a tag Git anotada `a5945d8ebb85b3313947d1e2c35ddce9b6a9cf8d` comprometida com `proposal-sha256 d13ea1d8886a79d61005a341de267dc10ded8139e057f261e79c2d9eff6e93b3`, validou os bytes do asset `certification.json` e resistiu a dispatches concorrentes ([runs 46111882403](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46111882403) e [46111884565](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46111884565)) e às reconciliações no Environment `release` ([runs 46280092354](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46280092354) e [46309962425](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46309962425)).
- **Por que H43 permanece classificado como `PARTIAL`**:
  - Conforme a diretriz da Seção 10 (*"Não gere uma nova release estável sem necessidade apenas para aumentar a quantidade de experimentos. Não modifique v7.2.1 ou outras releases históricas para provocar uma falha... Se não for possível realizar um experimento hospedado legítimo e seguro, mantenha H43 como PARTIAL e documente o motivo"*), não havia alteração funcional pendente no módulo Terraform que justificasse publicar uma release `v7.2.2` artificial apenas para injetar falha hospedada entre a criação da tag e da release. Além disso, reconhece-se arquiteturalmente que a API do GitHub não oferece transação atômica única entre `git push` da tag, criação da GitHub Release e upload de asset (uma tag estável já certificada torna-se consumível via Git imediatamente após o push da ref).

### 3.4 Resultado de H45 — Regressão Final e Preservação Histórica

Todas as suítes locais e auditorias remotas foram reexecutadas e aprovadas:

1. **Terraform Contract Tests ([scripts/certify.sh](file:///Users/tomasalric/Desktop/terraform-module-release-please-poc/scripts/certify.sh))**: `19 passed, 0 failed`, validação de `examples/complete`, schemas JSON e hashes `CI_POLICY`.
2. **Matriz de Política SemVer ([scripts/check-policy.cjs](file:///Users/tomasalric/Desktop/terraform-module-release-please-poc/scripts/check-policy.cjs))**: 10 casos aprovados (`fix`, `feat`, `feat!`, `BREAKING CHANGE`, `perf`, `docs`, `test`, `chore`, `refactor`, `ci`).
3. **Brownfield Local ([scripts/release/tests/brownfield.cjs](file:///Users/tomasalric/Desktop/terraform-module-release-please-poc/scripts/release/tests/brownfield.cjs))**: 9 cenários aprovados (`patch`, `minor`, `major`, `docs`, `no change`, `accumulated`, `tag only`, `inconsistent manifest 6.1.0`, `inconsistent manifest 6.2.5`).
4. **Integridade de Fingerprint e Baseline ([scripts/release/tests/integrity.cjs](file:///Users/tomasalric/Desktop/terraform-module-release-please-poc/scripts/release/tests/integrity.cjs))**: 11 categorias de arquivos + mudança de baseline + recusa de 7 estados inválidos de baseline.
5. **Recuperação de Publicação Parcial ([scripts/release/tests/recovery.cjs](file:///Users/tomasalric/Desktop/terraform-module-release-please-poc/scripts/release/tests/recovery.cjs))**: 7 cenários de fault injection aprovados.
6. **Verify Snapshot ([scripts/release/tests/verify-snapshot.py](file:///Users/tomasalric/Desktop/terraform-module-release-please-poc/scripts/release/tests/verify-snapshot.py))**: 16 cenários negativos recusados contra o snapshot real da `v7.2.1`.
7. **Auditoria Pós-Publicação ([scripts/audit-release.py](file:///Users/tomasalric/Desktop/terraform-module-release-please-poc/scripts/audit-release.py))**: Todas as 9 releases estáveis (`v6.2.0`, `v6.2.1`, `v6.3.0`, `v7.0.0`, `v7.0.1`, `v7.1.0`, `v7.1.1`, `v7.2.0`, `v7.2.1`) auditadas contra a API ao vivo do GitHub com 100% de preservação de commits, árvores, changelogs, manifests, certificados e `proposal-sha256`.

---

## 4. Contexto Operacional Corporativo (RUN & BUILD e Comitê Semanal) e Escopo das Próximas POCs

### 4.1 Modelo Operacional RUN & BUILD e Release Acumulativa (`D11`, `D12`)

A equipe de Containers Products opera no modelo **RUN & BUILD**:

- **RUN**: Atendimento de chamados, incidentes, bugs, correções e pequenas melhorias (associados a GitHub Issues com labels `type: bug`, `type: fix`, `type: documentation`).
- **BUILD**: Novas funcionalidades e evolução dos produtos e módulos Terraform (associados a GitHub Issues com labels `type: enhancement`, `type: documentation`).
- **Governança de acumulação e Comitê Semanal de Releases (Quinta-feira, ~1h)**:
  1. Mudanças ainda não aprovadas permanecem em suas respectivas feature branches (fora da `main`) e são certificadas individualmente via Release Candidates (`vX.Y.Z-rc.prN.sha7` ou `candidate/pr-N/sha7`), **não** entrando na release acumulativa enquanto não receberem aprovação humana e merge protegido na `main`.
  2. À medida que Feature PRs aprovados são integrados via squash merge na `main`, o Release Please cria e atualiza automaticamente um **único Release PR acumulativo** (`release-please--branches--main`), consolidando o maior incremento SemVer elegível e todas as entradas de `CHANGELOG.md` desde a última tag estável.
  3. Não há publicação automática imediata após cada Feature PR nem merge automático do Release PR: durante o **comitê semanal de lançamento de tags (toda quinta-feira)**, o time revisa as mudanças acumuladas e o certificado do Release PR, aprovando o squash merge protegido do Release PR para disparar a publicação automatizada da tag estável e da GitHub Release.

### 4.2 Escopo Transferido para as Próximas POCs (Seção 15)

| Iniciativa Futura | Repositório / Alvo | Escopo Transferido (Não implementado na POC 01) |
|---|---|---|
| **POC 02 — Brownfield & Multi-PR Certification** | Novo repositório futuro: `abc-modules-ecs-cluster` | Módulo ECS fictício baseado em `terraform_data`; histórico de releases manuais pré-existentes; introdução hospedada do Release Please (complementando **H35** e **H39**); consumo Terraform a partir de outro repositório; simulação de múltiplos engenheiros **RUN & BUILD** com Issues (`type: bug`, `type: fix`, `type: enhancement`, `type: documentation`); PRs simultâneos; atualização automática da previsão de versão e comentários nos PRs restantes (`S9`); release acumulativa certificando mudanças combinadas; simulação completa do comitê semanal de quinta-feira. |
| **POC 03 — Ephemeral Infrastructure Reuse** | Pipeline de testes efêmeros | Reutilização incremental de ambiente e preservação controlada do Terraform State entre candidatos acumulados; `Keep Cluster` automático; exclusividade de execução; `Destroy` manual / `DELETE ONLY`; integração com mecanismos existentes de Janitor e controle de retenção. |

---

## 5. Matriz de Fechamento F01–F15 (Seção 16)

| ID | Critério | Resultado Esperado | Resultado Observado e Evidência | Classificação |
|---|---|---|---|---|
| **F01** | Environment `release` configurado | Restringido à `main`. | Environment `release` (`id: 28930717052`) com `custom_branch_policies: true`, `branch_policy: main` (`id: 68750081`), `can_admins_bypass: false`, sem reviewers/timer. | **`PASS`** |
| **F02** | Secret fictício autorizado | Disponível apenas nos contextos permitidos. | `RELEASE_ENV_TEST_CANARY` acessível no job `release` (`environment: release`) na `main` ([run 46280092354](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46280092354), mascarado nos logs) e inacessível (`test -z "$CANARY"`) no job `authorize` sem Environment. | **`PASS`** |
| **F03** | Feature branch não autorizada | Acesso ao Environment bloqueado. | Dispatch na branch `poc/closure-s2-environment` ([run 46279798624](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46279798624), job [141399172126](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46279798624/job/141399172126)) bloqueado com `Branch "poc/closure-s2-environment" is not allowed to deploy to release due to environment protection rules.` | **`PASS`** |
| **F04** | Migração do PAT | Mesmo mecanismo de autenticação, novo escopo. | `RELEASE_PLEASE_TOKEN` mantido como Fine-grained PAT do Owner (`id: 82914085`) no Environment `release`, vinculado ao job `release` via PR [#37](https://github.com/TomasAlric/terraform-module-release-please-poc/pull/37). | **`PASS`** |
| **F05** | Repository Secret removido | Após validação e autorização do Owner. | Removido com autorização explícita do Owner (`gh api repos/.../actions/secrets` -> `total_count: 0`); credencial fictícia `RELEASE_ENV_TEST_CANARY` também removida após o teste. | **`PASS`** |
| **F06** | Publicação automatizada | Preservada sem aprovação adicional. | Reconciliação executada com sucesso na `main` sem intervenção manual pós-merge tanto antes ([run 46280092354](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46280092354)) quanto após a remoção do Repository Secret ([run 46309962425](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46309962425)). | **`PASS`** |
| **F07** | Governança S7 | Documentada, sem alterar rulesets. | Rulesets `28132014` e `28132710` e `.github/CODEOWNERS` preservados intactos; requisitos corporativos documentados em `docs/security-hardening.md`, `docs/corporate-integration-guide.md` e na Issue [#35](https://github.com/TomasAlric/terraform-module-release-please-poc/issues/35). | **`DEFERRED_TO_CORPORATE_ADOPTION`** |
| **F08** | Metadados obsoletos | Autorização final bloqueada. | `verify.py` valida `metadata_digest`; 16 cenários em `verify-snapshot.py` comprovam bloqueio para `title fix to feat`, `title feat to feat!`, `body breaking change` e `stale metadata digest`. Janela de UI em Feature PR encaminhada para aprofundamento na POC 02. | **`PASS`** |
| **F09** | Recuperação parcial | Validada no nível efetivamente executado. | 7 cenários de fault injection aprovados em `recovery.cjs` contra remoto Git bare + tag anotada `proposal-sha256` homologada na `v7.2.1` ([run 46111816814](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/46111816814)), sem criar release `v7.2.2` artificial. | **`PARTIAL`** |
| **F10** | Separação de privilégios | Validada no escopo disponível. | Workflows `candidate.yml`, `ci.yml` (read-only), `certification-comment.yml` e `release-please.yml` (`authorize` read-only vs `release` no Environment `release`) validados em código e no GitHub; revisão multi-usuário diferida para adoção corporativa (`S7`). | **`PASS`** (Escopo técnico da POC 01) |
| **F11** | Release acumulativa | Capacidade existente preservada. | Comprovada na Fase 1 (H05/H06, PR #12) e preservada em `candidate.cjs` e `preview.cjs` (`accumulatedCommits`), sem auto-merge e sem publicação direta por Feature PR. Simulação multi-engenheiro RUN & BUILD planejada para a POC 02. | **`PASS`** |
| **F12** | Regressão histórica | Nenhuma regressão relevante. | 19 testes Terraform (`certify.sh`), 10 casos SemVer (`check-policy.cjs`), `brownfield.cjs`, `integrity.cjs`, `recovery.cjs`, `verify-snapshot.py` e `audit-release.py` (9 releases) 100% aprovados. | **`PASS`** |
| **F13** | Inventário histórico | Tags e releases preservadas. | Todas as 9 releases estáveis (`v6.2.0` a `v7.2.1`), 10 pre-releases SemVer e referências candidatas anteriores preservadas com os mesmos commit SHAs, tree SHAs, notas e assets. | **`PASS`** |
| **F14** | Documentação | Relatório final concluído. | Publicado `docs/validation-report-final.md` e atualizados `README.md`, `docs/security-hardening.md`, `docs/architecture.md`, `docs/release-management.md`, `docs/corporate-integration-guide.md` e Issue [#35](https://github.com/TomasAlric/terraform-module-release-please-poc/issues/35). | **`PASS`** |
| **F15** | Escopo | Nenhuma implementação das POCs seguintes. | Nenhum repositório `abc-modules-ecs-cluster` criado, nenhuma infraestrutura AWS provisionada, nenhuma GitHub App criada e nenhuma reutilização de state da POC 03 implementada. | **`PASS`** |

---

## 6. Inventário Final de Releases Estáveis e Candidatas (Antes vs. Depois do Fechamento)

A comparação entre o inventário capturado na Fase 0 do fechamento (`main` em `996ec44`) e o estado final confirma que:

- **Nenhuma release estável ou pre-release histórica foi alterada, recriada ou removida** (19 objetos GitHub Release intactos: 9 releases estáveis `v6.2.0` a `v7.2.1` + 10 pre-releases `v7.1.1-rc.pr26.d299f87` a `v7.2.1-rc.pr33.99566ce`).
- **Última versão estável preservada**: `v7.2.1` (`082083dc6d66c6521d28e9f3e5c0df9308f8720d`, tree `192d4355f722292a23b07d2de74de35f36264306`, `.release-please-manifest.json` = `{"." : "7.2.1"}`).
- **Apenas referências candidatas isoladas (`candidate/pr-37/*` e a do PR de documentação final) foram adicionadas** pelo fluxo normal de certificação de PRs `ci:`/`docs:`, sem gerar Release PR nem nova versão estável.

---

## 7. Checklist de Pré-Requisitos para Adoção Corporativa (Transição da Issue #35)

Para aplicar a arquitetura homologada nesta POC 01 aos módulos Terraform corporativos (EKS e ECS):

- [x] **1. Configurar GitHub Environment `release` restrito à branch `main`** (Homologado na POC 01 — `F01`–`F06`).
- [x] **2. Armazenar `RELEASE_PLEASE_TOKEN` exclusivamente como Environment Secret em `release`** e remover qualquer cópia em nível de Repository Secret (Homologado na POC 01 — `S2`).
- [x] **3. Manter workflows de PR (`ci.yml`) estritamente com `permissions: contents: read` e `persist-credentials: false`**, isolando a criação de candidatos em `candidate.yml` (código da base) e o comentário final em `certification-comment.yml` (Homologado na POC 01 — `S1`).
- [x] **4. Validar a árvore Git completa (`HEAD^{tree}`), `metadata_digest`, `CI_POLICY` e a tag anotada `proposal-sha256` antes e após a publicação** (Homologado na POC 01 — `S3`–`S6`, `S9`).
- [ ] **5. (`S7` — Ambiente Corporativo) Ativar revisão independente obrigatória no ruleset da `main`**: `require_code_owner_review: true`, `required_approving_review_count >= 1`, `require_last_push_approval: true`, atribuindo `.github/workflows/*`, `scripts/release/*` e `scripts/certify/*` a uma equipe de plataforma/segurança em `.github/CODEOWNERS`.
- [ ] **6. (`S7` — Ambiente Corporativo) Criar ruleset de proteção de tags estáveis (`refs/tags/v*`)**: bloquear deleção, force-push (`non_fast_forward`) e atualização por identidades diferentes do publicador autorizado.
- [ ] **7. (`POC 02`) Executar a homologação brownfield hospedada e a simulação multi-PR RUN & BUILD / comitê semanal** no repositório dedicado `abc-modules-ecs-cluster`.
