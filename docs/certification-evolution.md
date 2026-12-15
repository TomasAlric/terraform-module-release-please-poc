# Containers Products · certificação e previsão de release

**Encerramento experimental · 15/12/2026.** O consumidor dinâmico reduziu a geração de HCL para os casos compatíveis e reproduziu a decisão do executor legado no upgrade histórico. O [comentário real](https://github.com/TomasAlric/terraform-module-release-please-poc/pull/44#issuecomment-7734889327) mostrou a versão prevista e separou o impacto individual do acumulado sem atribuir aprovação. O Copilot CLI reconheceu a substituição planejada, mas inferiu uma validação ausente a partir de um trecho incompleto. Preservar as decisões determinísticas.

[Guia do adapter](../experiments/dynamic-source/GUIDE.md) · [Comentário e snapshots](compact-comment.md) · [Matriz de revisão](review-options.md) · [Exercício da CLI](review-exercise.md) · [Decisões V2, piloto e prompt operacional](adoption-v2.md) · [Integração ECS](https://github.com/TomasAlric/abc-modules-ecs-cluster/blob/5aba7431fd1f3a89a6a51bf966a1a0d116844804/docs/certification-evolution.md)

| Decisão | Aplicação recomendada |
| --- | --- |
| ADOPT | Contratos no PR, mocks de providers, recursos e dados, testes negativos, JUnit e revisão humana com resultados determinísticos |
| EVALUATE | Renderer compacto em modo de leitura, depois consumidor dinâmico compatível em piloto supervisionado. Avaliar paralelismo, validação entre variáveis e state key como testes auxiliares. Revisão nativa em modo de comentário ou CLI isolada conforme autorização |
| KEEP LEGACY | Executor Day 0/Day 2, migrações, análise e apply do mesmo binário, política v4, estado, recuperação, limpeza, publicação e credencial do fluxo de release |
| BLOCKED | Agentic Workflows com Copilot no laboratório sob o pré-requisito de autenticação documentado. Processamento de dados reais por IA depende de decisão explícita do responsável |

## Ponto de partida e alcance

Ambos os checkouts iniciais estavam limpos. As novas branches `poc/certification-evolution` partiram dos commits da rodada anterior. Conferimos histórico, tags, releases, rulesets, manifests, workflows e o relatório antes das mudanças. Nas duas raízes continua valendo `>= 1.6.6, < 2.0.0`. Terraform 1.6.6 e 1.17.3 rodaram em raízes independentes. O motor de previsão é Release Please 17.6.0 da instalação.

| Referência | Commit | Tree |
| --- | --- | --- |
| ECS main · v6.3.1 | `7e2c444168a12fe3a18e28c1f24d67f2723828af` | `57df42f6b4857e960d8caaa03bf828e85af39dca` |
| ECS · início no experimento anterior | `f6ddc288ab53a1162a9e694e0e009bdfc3781695` | `199ec6348f2c0255134b568181f61136fc564d91` |
| Framework main · v7.2.1 | `ff9f5a8092302751a35a130dddd0365eea36bcd0` | `a03d12f3ff418bb614e1b4eb491e19c30d5807a7` |
| Framework · início no experimento anterior | `c37620bd5ebe5491faa8dc05a27808fb13e5d472` | `32199664270cb183767d9549a37f928047f8e9a9` |
| ECS · código e guias | `5aba7431fd1f3a89a6a51bf966a1a0d116844804` | `f9e398c2ec345b1a5b4e9d1e7b7203c5176a9b73` |
| Framework · código corrigido antes deste relatório | `3c16f56cf7acbf9157e44a158bd5ad7bf617b80b` | `37f370145f221b2cf1406b9e9f1e3b57da90fd4f` |
| Demonstração · head final dos rascunhos fechados | `beea09fa2ecb5c48e1368b601832ce06ef1dd6e7` | `78e3fe0ab256e8b17bf3be1522770f14b1849b7e` |

**Evidência anterior.** [Relatório e benchmark](modern-terraform-testing.md), ECS [49534859452](https://github.com/TomasAlric/abc-modules-ecs-cluster/actions/runs/49534859452), framework [49534858397](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/49534858397) e troca funcional [49534531253](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/49534531253). As cinco medições de espera sintética por cenário deram medianas de teste de 2,934 s sequencial e 0,430 s com oito runs no Actions em 1.17.3. Os números não medem o adapter, custos ou duração de clusters. A prova anterior de state key mostrou replanejamento em apply separado.

**Responsabilidades.** No ECS, `scripts/certify/` executa os cenários e `scripts/release/` usa o preview v3. O writer lê campos do texto antigo para invalidar resultados. No framework, a instalação escolhe a matriz, a CLI e o adapter, `kit/adapters/run.sh` recebe pedido e executor, `kit/certification/` analisa e agrega, `kit/release/` reconstrói a proposta, verifica a evidência e gerencia o comentário. O export central ganhou apenas o renderer. Templates de módulo e arquivos ativos protegidos por hash seguem iguais.

```mermaid
flowchart TD
  P[Feature PR ou Release PR] --> I[Validar identidade e previsão com Release Please]
  I --> F[Greenfield da candidata]
  I --> B[Brownfield com stable em state novo]
  B --> S[Mesmo consumidor e state com SHA da candidata]
  S --> G[Plano binário e análise JSON]
  G -->|Autorizado| A[Apply do mesmo binário e validação de IDs]
  G -->|Reprovado| X[Bloquear e recuperar]
  F --> C[Contratos, runtime exigido, idempotência e cleanup]
  A --> C
  C --> V[Gate e evidência por tentativa]
  V --> R[Apresentação no PR]
  V --> H[Revisão da árvore combinada e decisão humana]
  H -->|Release PR autorizado| L[Publicação pelo fluxo vigente]
```

O desenho representa o fluxo alvo. A matriz isolada implementa somente os cenários históricos indicados. Não emite certificado operacional nem executa a publicação.

## A · consumidor e executor

[Implementação](../experiments/dynamic-source/adapter.py) e [teste](../experiments/dynamic-source/test_adapter.py) na revisão `45010b1`, com correção de portabilidade em `3c16f56`. O repositório de referência forneceu a tag v6.2.1 e seu certificado. O teste usa uma lista fixa de revisões históricas verificadas, com a candidata fixada em SHA completo. O adapter rejeita outra origem e não resolve versões. Em produção a identidade continua vindo de `buildRequest`. [Terraform 1.15](https://github.com/hashicorp/terraform/releases/tag/v1.15.0) introduziu as [expressões de source](https://developer.hashicorp.com/terraform/language/modules/configuration#source-and-version-expressions). O experimento só habilita o caminho em 1.17.3.

| Verificação | Executor instalado | Adapter opt-in |
| --- | --- | --- |
| Instalação | Gera HCL para os perfis defaults e custom | Duas instalações limpas da candidata com a mesma definição e parâmetros por perfil |
| Upgrade | Consumidor externo escreve HCL na instalação e na troca | Uma definição também serve ao terceiro diretório. Zero reescritas de HCL durante o upgrade. Apenas `ecs_ref` mudou. Permanecem dois inits e os contratos |
| Resultado comparável | Defaults com 1 atualização e 4 no-ops. Sete atualizações no total dos três cenários legados | Defaults com 1 atualização e 4 no-ops, sem criação, troca ou exclusão. Fargate e migração histórica permanecem no legado |
| Identidade | Consumidor externo verifica lineage e três IDs críticos | Confere os cinco endereços e IDs da fixture no mesmo lineage, inclusive o marcador de carga |
| Decisão | Execução autorizada após análise, plano posterior limpo, destroy | Mesmo resultado na matriz restrita. Teste adicional comprova rejeição ao exigir contratos e runtime ausentes |

O caminho novo troca geração de HCL por seleção e verificação explícitas. Acrescenta código de adapter e testes. Não foi demonstrada redução líquida de manutenção. Cada execução usa seu próprio state. A comparação entre executores exige preservação dentro de cada trajetória, sem comparar UUIDs gerados por instalações independentes.

**Execução integrada.** No [run 49539449143](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/49539449143), `1c1b16f8d3a75f46632a154a2abda26022aa6b1e` passou a `65cf32dc21790f16a023fcfdf5f31845f2aa39c2`. As árvores e origens estão no [guia](../experiments/dynamic-source/GUIDE.md). A mudança acrescentou `maintenance_window` ao input de `module.ecs_cluster.terraform_data.node_group`. O SHA-256 do plano aprovado e aplicado foi `7a53b38140072e1d7112ca8b3e86f4425327c2afd280b9a905e1fe897a35d4ac`. O hash do lineage antes e depois foi `ef6909939f661ef28adeebfc5becb9ad12c6f30b157b89b11585ea9baeb20ecc`. O plano posterior retornou 0 e o cleanup deixou zero recursos. No reteste local o plano da execução independente manteve o digest `0540890b5978afaccd90fd255390e2726518eb3a4a4051850918cf60dceeb945` entre análise e apply. [Semântica do apply de plano salvo](https://developer.hashicorp.com/terraform/cli/commands/apply).

**Falhas e correções.** A suíte recusou download indisponível, substituição crítica, alteração do plano binário e contenção de lock em apply e destroy. Nos três primeiros casos, somente a baseline recebeu apply. A primeira execução Linux [49539029210](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/49539029210) revelou que a injeção com `flock` permitiu avançar o apply sintético e o teste de state falhou. O runner era descartável, sem prova de cleanup dessa tentativa. A correção usa `lockf` conforme o [lock POSIX do Terraform](https://github.com/hashicorp/terraform/blob/v1.17.3/internal/states/statemgr/filesystem_lock_unix.go) e verifica o estado observado depois de permitir a limpeza. No reteste, as cinco falhas produziram gate FAIL e terminaram sem recursos. O retry do destroy preservou a reprovação. Falha parcial remota e recuperação após perda de runner continuam pendentes.

## B · apresentação e prova no GitHub

O [renderer](../kit/release/compact-comment.cjs) e os [testes](../kit/release/tests/compact-comment.cjs) entraram em `0ec1702`. [Antes](compact-before.md) expõe onze linhas de versão e identidade antes do status. [Depois](compact-after.md) mostra previsão, estado, checks e impacto agregado, com identidades em detalhes. São snapshots simulados, com o gate Python real sobre cenários sintéticos e resposta do verificador simulada. A suíte de autenticidade exercita o verificador em separado. [Guia de integração e estados](compact-comment.md).

**Dados reais do [PR 44](https://github.com/TomasAlric/terraform-module-release-please-poc/pull/44#issuecomment-7734889327)**

| Evento na mesma revisão | Resultado observado |
| --- | --- |
| [Abertura](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/49539712128) | Estável v7.2.1, previsão v7.3.0 MINOR da base experimental, incremento individual NONE |
| [Somente título](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/49539814065) | Individual PATCH, acumulado MINOR, mesma previsão, mesmo comentário |
| [Somente descrição](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/49539933683) | Digest dos metadados passou de `9fc18a1c…` para `610012ef…`, texto visível igual |
| [Reexecução sem mudança](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/49539933683/attempts/2) | Um comentário de `github-actions[bot]`, ID `7734889327`, corpo idêntico e `updated_at` inalterado em `2026-12-15T12:28:35Z` |

O [workflow de demonstração](../.github/workflows/certification-preview.yml) separou cálculo em leitura e escrita do comentário. Ambos usaram checkout da base experimental, com origem, autor, rascunho e branches restritos. A previsão veio do motor real. Sem RC nem certificado, o comentário indicou **Sem resultado verificável**. Não há nova versão publicada. A branch de origem de ambos foi `poc/certification-comment-demo`. Os dois rascunhos foram fechados sem merge.

No primeiro rascunho, [o controle de arquivos](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/49539144713) recusou READMEs de fixtures descobertos pela estratégia Terraform do Release Please. Renomeamos os guias para `GUIDE.md` nas branches novas e preservamos a lista de arquivos permitidos. O [evento seguinte](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/49539559581) ainda apontava para a base anterior e a escrita foi bloqueada. O PR 44 usou a base corrigida. Concorrência entre dois PRs, avanço de stable, aprovação autenticada e recertificação foram exercitados em testes automatizados com fixtures. A homologação operacional do writer permanece pendente.

## C · revisão consultiva

[Comparativo com fontes oficiais e controles](review-options.md) · [Exercício real de cinco casos sintéticos](review-exercise.md). A sessão pessoal da CLI processou somente descrições selecionadas. Não executou ferramentas, não delegou ao Cloud Agent nem teve função na certificação. Um erro de inferência sobre a ausência de regex e a ausência de avaliação independente por CODEOWNER impedem recomendar automação da revisão. Code Review nativo **NOT_EXECUTED**. Agentic Workflows com Copilot no laboratório **BLOCKED** pelo requisito documentado de credencial adicional. Não se habilitou integração de IA no Actions.

## Aceite e rastreabilidade

| ID | Estado | Evidência e limite |
| --- | --- | --- |
| A01 | PASS | Inventário acima e [rodada anterior](modern-terraform-testing.md). Mains, branch anterior e árvores identificadas |
| A02 | PASS | [Um HCL](../experiments/dynamic-source/consumer/main.tf) cobre três diretórios. Só `ecs_ref` mudou |
| A03 | PASS | Binário, lineage, 5 IDs, idempotência e cleanup em [49539449143](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/49539449143) |
| A04 | PASS | Fallback 1.6.6, migração incompatível roteada ao legado, Fargate e v6.1.1 no replay legado |
| A05 | PASS | Cinco falhas reais na fixture, origem indevida e matriz incompleta reprovadas após correção |
| B01 | PASS | Release Please calcula PATCH, MINOR, MAJOR e NONE. Evidência real da diferença individual/acumulado no PR 44 |
| B02 | PASS | [Estados e snapshots](../kit/release/tests/compact-comment.cjs). Falha sem relatório autenticado aponta ao CI. Detalhes do cenário ficam no summary do job |
| B03 | PASS | Upsert real com edição e reexecução. [Concorrência e invalidação](../kit/release/tests/brownfield.cjs) com PRs simulados e motor real |
| B04 | PASS | Arquivos de autorização e políticas inalterados. [Verificação de evidência](../kit/release/tests/evidence.py), integridade e recuperação. Publicação real NOT_EXECUTED |
| C01 | PASS | [Matriz de produtos, autorização, inferência e custos](review-options.md) |
| C02 | PASS | [Modelo de parecer separado](review-options.md#modelo-de-parecer) sem acesso ao gate |
| C03 | PARTIAL | CLI pessoal PASS, sem comparação independente com revisor humano. Condições externas no comparativo |
| R01 | PASS | ECS 18/18 e framework 19/19, cada um nas duas versões, local e Actions |
| R02 | PASS | Logs, suítes, JUnit e digests conferidos. [ECS](https://github.com/TomasAlric/abc-modules-ecs-cluster/actions/runs/49539056823) e [framework](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/49539449143). [Reteste final ECS](https://github.com/TomasAlric/abc-modules-ecs-cluster/actions/runs/49540396194) |
| R03 | PASS | Duas mains, 35 tags do ECS, 32 do framework, 30 e 19 registros de release, respectivamente, e quatro rulesets ativos preservados. Apenas branches experimentais e rascunhos isolados |
| R04 | PASS | [Decisão, piloto, rollback e prompt](adoption-v2.md). A homologação de clusters reais está fora desta prova |

### Artefatos da integração

Digest SHA-256 do ZIP conferido após download. Estes IDs pertencem aos runs de integração citados em R02. A retenção dos artefatos de laboratório é de 14 dias. Os contratos originais rodaram em diretórios independentes. JUnit em 1.17.3 confirmou 18 e 19 casos sem falha ou skip. Os JSON do adapter registram hashes e resultados sintéticos. State e plano binário ficaram fora dos uploads.

| Run e versão | Artefato | SHA-256 |
| --- | --- | --- |
| ECS · regression-1.17.3 | [16879551299](https://github.com/TomasAlric/abc-modules-ecs-cluster/actions/runs/49539056823/artifacts/16879551299) | `c25552143f0c630fd5f0d512dde0d3207a6a83d3376239a9e55965069fb06132` |
| ECS · regression-1.6.6 | [16879531466](https://github.com/TomasAlric/abc-modules-ecs-cluster/actions/runs/49539056823/artifacts/16879531466) | `a0936e01390f66fe7220f83d92acd486d385e509029c1c913b0322b84fa4ff09` |
| Framework · regression-1.17.3 | [16879971330](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/49539449143/artifacts/16879971330) | `cea81daaf2acd19ba087d6c8b69c15f7b305d720273887e1645e95a37bac7a0d` |
| Framework · regression-1.6.6 | [16878413506](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/49539449143/artifacts/16878413506) | `94860ea8cd1fe2b7ffb11076786bedbff6e4f4bc57f9acebc2b1d050d7ca850b` |

Para reproduzir, use um checkout isolado por CLI e execute `terraform init -input=false` e `terraform test -no-color` na raiz de cada módulo. Em 1.17.3 inclua `-junit-xml=contracts.xml`. No framework, rode `bash validation/check.sh` e o [replay](../experiments/dynamic-source/GUIDE.md). No ECS, siga o [exemplo compartilhado](https://github.com/TomasAlric/abc-modules-ecs-cluster/blob/5aba7431fd1f3a89a6a51bf966a1a0d116844804/experiments/certification-preview/GUIDE.md). Os workflows de regressão rodam apenas em push da branch experimental. Não levar os workflows de laboratório à instalação ativa.
