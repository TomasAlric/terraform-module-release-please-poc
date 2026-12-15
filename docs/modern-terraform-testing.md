# Modern Terraform Testing — relatório experimental

Os experimentos comparam Terraform 1.6.6 e 1.17.3 em um módulo ECS sintético e no seu executor de certificação. As branches de trabalho são `poc/terraform-modern-testing`. Os módulos originais mantêm `required_version = ">= 1.6.6, < 2.0.0"`.

## Baselines e configuração

| Repositório | Main na baseline | Latest | Contratos em 1.6.6 | Contratos em 1.17.3 |
| --- | --- | --- | ---: | ---: |
| ECS | `7e2c444168a12fe3a18e28c1f24d67f2723828af` | v6.3.1 | 18/18 | 18/18 |
| Framework | `ff9f5a8092302751a35a130dddd0365eea36bcd0` | v7.2.1 | 19/19 | 19/19 |

As distribuições oficiais das duas versões foram verificadas por SHA-256. As suítes rodaram em macOS ARM64 e GitHub Actions Linux x86_64, com states independentes por versão. As instalações do consumidor e os upgrades usaram `terraform_data`. O AWS Provider 6.64.0 foi instalado somente nas fixtures que simulam todas as configurações do provider. Os mocks rodaram com tráfego IP bloqueado localmente e em namespace sem rede externa no Actions. [Terraform 1.6.6](https://releases.hashicorp.com/terraform/1.6.6/) · [Terraform 1.17.3](https://releases.hashicorp.com/terraform/1.17.3/)

## Source dinâmico com alteração funcional

| Revisão do módulo ECS | Commit instalado | Tree SHA |
| --- | --- | --- |
| Baseline v6.2.1 | `1c1b16f8d3a75f46632a154a2abda26022aa6b1e` | `887d931123bcdd1975991240d53a9df9fab61e8b` |
| Candidata histórica, commit que introduziu a janela de manutenção | `65cf32dc21790f16a023fcfdf5f31845f2aa39c2` | `d0d061ea6408b2f65564937ff20658af8f7e8fcc` |

A candidata histórica é filha direta da baseline e sua mudança entrou na v6.3.0. A escolha isola a funcionalidade de janela de manutenção das demais mudanças da release. A revisão acrescenta um input opcional ao módulo e grava seu valor padrão em `terraform_data.node_group.input`. A prova em 1.17.3 instalou a baseline, verificou o primeiro no-op e alterou exclusivamente `ecs_ref` no consumidor. HCL, capacidade desejada 2 e os demais inputs ficaram iguais. O plano mostrou `maintenance_window` ausente antes e igual a `sun:03:00-sun:04:00` depois. [Diff entre os dois commits](https://github.com/TomasAlric/abc-modules-ecs-cluster/compare/1c1b16f8d3a75f46632a154a2abda26022aa6b1e...65cf32dc21790f16a023fcfdf5f31845f2aa39c2)

O analisador aprovou uma atualização in-place e zero criações, substituições ou exclusões. O apply executou o binário cujo SHA-256 foi conferido antes da aplicação e verificou o valor persistido. O mesmo state preservou lineage, cinco endereços e cinco IDs. O plano de idempotência saiu com código 0 e o destroy deixou zero recursos. No run hospedado, o serial avançou de 6 para 8. O SHA-256 do plano binário aprovado e aplicado foi `1218cf87d57bf763873031d67cbac71ad958c03414eaee78096514deaa7baaee`. O SHA-256 do JSON analisado foi `3ad09a34b29b715ea8b94e73d54415059b8de814780dfa2ae418e911c545f7e6`. [Run hospedado do upgrade](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/49534531253)

O executor oficial Day 0 e Day 2, a partir do commit `7e2c444168a12fe3a18e28c1f24d67f2723828af`, repetiu o par por SHA em 1.6.6 e 1.17.3. O consumidor externo `afd4d182d36f1bef06d1fce4e5c4d56fdf4035f5` verificou os mesmos objetos Git, o lineage, a identidade crítica, a idempotência e o cleanup em seu próprio state. O cenário Day 2 `defaults`, que também troca apenas a referência, mostrou uma atualização in-place sem impacto destrutivo. Os replays Fargate com inputs alterados e com origem em v6.1.1 continuam cobertos e são cenários distintos. A compatibilidade em 1.6.6 foi demonstrada pelo executor legado. Source dinâmico exige Terraform 1.15.0 ou superior no consumidor experimental.

O controle da primeira rodada permanece no runner. Estável `afb280745bc423bc07b5032e0f936b983d430fe3` e candidata `7e2c444168a12fe3a18e28c1f24d67f2723828af` têm os mesmos arquivos Terraform. Esse par demonstrou no-op na troca de ref, recuperação de SHA inválido e apply do plano salvo com mudança de input. A evidência de evolução funcional do código vem do par histórico acima.

## Decisões

| Decisão | Funcionalidade | Resultado, requisito e limite |
| --- | --- | --- |
| **ADOPT** | Mock Providers | **PASS**. Terraform 1.7+. Plan e apply de contrato com todos os providers da fixture simulados e sem chamadas AWS. |
| **ADOPT** | Mock Resources e Data Sources | **PASS**. Terraform 1.7+, com `override_during = plan` a partir de 1.11. A fixture cobre ECS, Launch Template, ASG, Capacity Provider, Security Group, EBS, IMDSv2, Spot e SSM. Usar valores que satisfaçam o schema e separar mocks de plan e apply quando o timing for relevante. |
| **ADOPT** | Testes negativos | **PASS**. `expect_failures` no Terraform Test 1.6+. As mutações de IMDSv2, criptografia EBS e Spot acionaram as asserções correspondentes. As mutações do limite de capacidade foram detectadas. |
| **ADOPT** | JUnit nativo | **PASS**. Estável desde 1.11. Os relatórios foram analisados e conferidos para casos aprovados, `failure`, `error` e `skipped`. |
| **EVALUATE** | Source dinâmico | **PASS**. Terraform 1.15+. A troca exclusiva de SHA executou uma mudança funcional em 1.17.3. Homologar os consumidores e as ferramentas que interpretam HCL antes de adotar em escala. |
| **EVALUATE** | Paralelismo em suítes representativas | **PASS** em carga sintética. Runs paralelos disponíveis em 1.12 e limite de runs em 1.13. Medir CPU, memória e duração em suítes representativas para definir limites. |
| **EVALUATE** | Validação entre variáveis e compatibilidade | **PASS** em 1.17.3, sintaxe disponível em 1.9+. O parser de 1.6.6 a rejeitou. A precondition equivalente passou em 1.6.6 e 1.17.3. |
| **EVALUATE** | State Key para testes auxiliares | **PASS** para continuidade de state interno, preservação dos cinco IDs, idempotência e teardown inclusive após falha de apply parcial. Disponível desde 1.11. |
| **KEEP LEGACY** | Executor oficial Day 0 e Day 2 | **PASS** nos cenários sintéticos originais e no par histórico. Preservar a cobertura de consumidores, os cenários históricos e as verificações existentes. |
| **KEEP LEGACY** | Análise e aplicação do mesmo plano binário | **FAIL** como garantia de `state_key`. Um apply nativo aceitou valor distinto daquele do plan anterior. O executor oficial usa plano salvo. |
| **KEEP LEGACY** | Política v4 | Preservar os gates e as evidências operacionais existentes. Os resultados aqui são experimentais. |
| **KEEP LEGACY** | Gerenciamento de state e cleanup existentes | **BLOCKED** para backend por run e retenção com a CLI estável 1.17.3. State durável, recuperação, locking e coordenação de runtime permanecem com o executor existente. |

O teste nativo de upgrade confirmou o teardown de cinco recursos após erro de plan e de seis após apply parcial. O recurso adicional recebeu um ID antes da falha. A suite somou dez runs aprovados, dois erros intencionais e dois skips. O contraexemplo de replanejamento comparou `candidate` no plan com `different-from-plan` após o apply. A disponibilidade de sintaxe e CLI foi conferida nos changelogs oficiais. [1.7](https://github.com/hashicorp/terraform/blob/v1.7.0/CHANGELOG.md) · [1.9](https://github.com/hashicorp/terraform/blob/v1.9.0/CHANGELOG.md) · [1.11](https://github.com/hashicorp/terraform/blob/v1.11.0/CHANGELOG.md) · [1.12](https://github.com/hashicorp/terraform/blob/v1.12.0/CHANGELOG.md) · [CLI 1.13](https://github.com/hashicorp/terraform/blob/v1.13.0/internal/command/arguments/test.go) · [1.15](https://github.com/hashicorp/terraform/blob/v1.15.0/CHANGELOG.md)

## Benchmark

Cinco amostras por linha e por ambiente, com oito runs independentes de espera local por amostra. Tempos são medianas em segundos e memória é o pico mediano de RSS do teste, em KiB. A medição considera agendamento de runs e as amostras mantiveram estados independentes.

| Terraform / runs | Init local | Teste local | RSS local | Init Actions | Teste Actions | RSS Actions |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.6.6 / 1 | 0,027 | 3,058 | 58.704 | 0,031 | 2,949 | 61.752 |
| 1.17.3 / 1 | 0,028 | 3,030 | 75.520 | 0,032 | 2,934 | 84.816 |
| 1.17.3 / 2 | 0,030 | 1,530 | 76.688 | 0,032 | 1,499 | 87.248 |
| 1.17.3 / 4 | 0,027 | 0,781 | 78.544 | 0,032 | 0,779 | 90.444 |
| 1.17.3 / 8 | 0,032 | 0,408 | 82.272 | 0,033 | 0,430 | 90.384 |

O nível 8 acelerou a fixture 7,42× localmente e 6,82× no runner hospedado, com aumento de RSS de 8,9% e 6,6%. Na suíte ECS original executada em sequência, a mediana local mudou de 0,093 s para 0,083 s. Os ganhos do benchmark caracterizam sobreposição de espera local. Latência de APIs, infraestrutura real, carga do runner e uso de providers exigem medições próprias.

## Proposta de evolução da decisão de arquitetura — V2

1. Fixar a versão e a integridade do binário do executor de testes separadamente do requisito mínimo do módulo. Preservar a matriz de compatibilidade com os consumidores atuais.
2. Incorporar mocks com provider fixado e mapeamento explícito, testes negativos com diagnósticos esperados e JUnit validado como evidência de contrato. Exigir valores simulados válidos para o schema e demonstrar que mutações acionam as asserções.
3. Usar evidência de suítes representativas para decidir o limite de concorrência. Reservar o piloto de State Key para sequências auxiliares com identidade e teardown verificáveis.
4. Homologar source dinâmico em consumidores reais com referências Git por SHA e verificação do checkout, do plano e do state. Incluir pelo menos uma mudança de código com inputs fixos e uma falha de resolução de referência.
5. Preservar os gates da política v4, Day 0 e Day 2, análise e apply do plano salvo, lineage, idempotência, gerenciamento e recuperação de state e cleanup. Exigir demonstração equivalente de integridade e recuperação antes de avaliar a substituição do executor.

[Exemplos de mocks, testes negativos, JUnit e benchmark](https://github.com/TomasAlric/abc-modules-ecs-cluster/tree/38219374666597aa309f949b3c6b493dd6bdc90e/experiments/modern-testing) · [Exemplo de State Key](https://github.com/TomasAlric/terraform-module-release-please-poc/tree/8cb264536f61efbaa8be73a34b1922eda43ee14a/validation/modern-testing/state-key) · [Source dinâmico e comparação histórica](https://github.com/TomasAlric/terraform-module-release-please-poc/tree/22e0387f7f93f841b15a8e0e9fd9b5ba8bd0888f/experiments/dynamic-source)

## Evidências hospedadas

Os IDs identificam os artefatos do GitHub Actions. Os digests são SHA-256 dos ZIPs retornados pela plataforma. A duração da retenção configurada é de 14 dias.

| Repositório e run | Commit testado | Artefato | ID | SHA-256 |
| --- | --- | --- | ---: | --- |
| ECS [49531194995](https://github.com/TomasAlric/abc-modules-ecs-cluster/actions/runs/49531194995) | `38219374666597aa309f949b3c6b493dd6bdc90e` | Contratos 1.6.6 | 16872843012 | `29a92711ca371a02e7a4d59aca2e00c301d07778730c2d9ea0cac2e376de02a5` |
| ECS 49531194995 | `38219374666597aa309f949b3c6b493dd6bdc90e` | Contratos 1.17.3 | 16873947183 | `71f64b134e85acf3e24039cda2b9deee18567647c32b47e1e271b889d1dfbe94` |
| ECS 49531194995 | `38219374666597aa309f949b3c6b493dd6bdc90e` | Mocks, JUnit e benchmark | 16873177800 | `930b39a8e551701e275087dc809b80a1337bc160f552b59310ac3e41b112e7a9` |
| Framework [49530500919](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/49530500919) | `8cb264536f61efbaa8be73a34b1922eda43ee14a` | Contratos e legado 1.6.6 | 16874080435 | `ff19c11b513ca8917dc893aeb8a6410f72c38841d724242cefd874c99b944d69` |
| Framework 49530500919 | `8cb264536f61efbaa8be73a34b1922eda43ee14a` | Source e State Key 1.17.3 | 16874300525 | `6560366b6f5f54ff8741f7b16d7210e7f62e5e6d1971b32c41bf6b13cd8971b2` |
| Framework [49534531253](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/49534531253) | `22e0387f7f93f841b15a8e0e9fd9b5ba8bd0888f` | Contratos e legado histórico 1.6.6 | 16877702539 | `5eb2cd43ea2c1b9034dfda802932820ac38a938dc647c5c17c01ff56b08bbcd0` |
| Framework 49534531253 | `22e0387f7f93f841b15a8e0e9fd9b5ba8bd0888f` | Source funcional, legado e State Key 1.17.3 | 16877697757 | `738cef2a933b9014f77c1e671e333211167108482c6422f5772a6a9478ea3aac` |

Os três runs concluíram com sucesso. Os Tree SHAs dos commits testados foram `1a4ff01900c5fc06152a92bfae0e05b07ed78930` no ECS, `a0e26dcb9b793d6c172155633bd1783b4e901d59` no framework na primeira rodada e `ef4b9d02ae131853452a667c817cdebb3b960064` no framework no complemento. Os dois ZIPs do complemento foram baixados e seus hashes recalculados.

As mains, releases, tags, workflows existentes e a política v4 integram a baseline preservada. As execuções usaram recursos sintéticos, sem provisionamento AWS e sem certificados operacionais.
