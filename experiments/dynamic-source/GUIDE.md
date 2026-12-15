# Source Git dinâmico no consumidor ECS sintético

O consumidor mantém os endereços `module.ecs_cluster` e
`terraform_data.consumer_workload_marker` do [consumidor externo existente][consumer].
A referência do módulo entra por `ecs_ref`, uma variável `const = true`.
O Terraform resolve a expressão durante `init`. O experimento usa Terraform
1.17.3. A sintaxe de source dinâmico está disponível a partir de 1.15.0.
[Release Terraform 1.15.0][release] · [Documentação de source dinâmico][docs]

## Adapter opt-in para instalação e upgrade

**EVALUATE** para o consumidor compatível. O executor Day 0/Day 2 continua
padrão. O adapter só participa desta reprodução histórica. Nenhum caminho de
publicação, política ou versão mínima dos módulos muda.

Na raiz do framework, escolha uma CLI no `PATH` e um diretório de saída novo
por execução. Requer Linux ou macOS, Bash, Git, jq, curl, Node, Python 3.9+
e acesso HTTPS público ao GitHub. Os processos Terraform usam backend local
e apenas `terraform_data`. O teste dispensa tokens.

```sh
python3 experiments/dynamic-source/test_adapter.py --output "$(mktemp -d)/replay"
```

| Seleção antes de iniciar | Comportamento |
| --- | --- |
| Sem opção explícita | Usar os scripts oficiais |
| Terraform 1.6.6 | Executar os scripts oficiais, sem interpretar o HCL moderno |
| Mudança de contrato, nome, endereço ou inputs obrigatórios | Usar a migração revisada do executor legado, com análise do plano. A prova mantém os cenários Fargate e histórico nesse caminho |
| `consumer=dynamic-sha`, `contract=compatible` e CLI 1.17.3 | Rodar também o [adapter](adapter.py) com o [consumidor comum](consumer/main.tf) por meio de [run.sh](../../kit/adapters/run.sh) |

A [versão 1.15.0][release] introduziu expressões no source. A CLI homologada
nesta prova é 1.17.3. O valor constante de `ecs_ref` precisa estar disponível
durante [init][init]. A raiz fixa o repositório e recebe o SHA completo por
`consumer.auto.tfvars.json`. A troca usa `init -upgrade`, que pode também
atualizar outros módulos e providers. Antes de um piloto, verificar pins e
diferenças no lockfile. Fontes consultadas em 15/12/2026.

1. O [teste](test_adapter.py) confere a tag histórica v6.2.1, a release e
   `certification.json` pelo `validateBaseline` do ECS fixado em `7e2c444`.
   Usa o par histórico da tabela abaixo para montar um pedido de reprodução.
   O adapter confere tentativa, origem permitida, commit e tree. Cada
   instalação confere manifest, origem Git, HEAD, tree e conteúdo limpo.
2. Greenfield instala a **candidata** em duas raízes novas e valida os
   contratos defaults e custom. Brownfield cria sua própria baseline estável,
   confere a idempotência, muda somente `ecs_ref` e mantém diretório e state.
   O analisador existente lê o JSON do plano salvo. O SHA-256 do binário é
   conferido antes e depois do apply. Verificam-se a janela de manutenção,
   o lineage, os cinco endereços e IDs, a idempotência e o inventário vazio.
3. Compare `summary.json`, `*.observations.json` e `legacy/legacy-day2.json`.
   O cenário defaults legado também prevê uma atualização e quatro no-ops.
   O total de sete atualizações cobre três cenários distintos (1 + 4 + 2).
   O consumidor externo legado valida as mesmas revisões, o lineage e três
   identidades críticas. O teste compara preservação em cada state isolado.

Antes, os dois casos Day 0 do candidato geravam dois HCL diferentes e
o [consumidor externo][consumer] escrevia HCL na instalação e no upgrade.
Agora uma definição cobre três raízes isoladas, com zero reescritas de HCL
no upgrade. Continuam necessários perfis, contratos, dois inits e a análise
de plano. Não se inferem ganhos de tempo ou custo.

**Falhas.** Origem desconhecida falha na validação. SHA indisponível exige
restauração e verificação da baseline com state intacto. Substituição crítica
e alteração do binário após a análise bloqueiam o apply. Contenção do lock
no apply ou no primeiro destroy mantém a reprovação mesmo após cleanup
concluído. Uma falha persistente de cleanup preserva o diretório local para
recuperação enquanto o runner existir. Evite alternar executores num state
parcial. Verifique o inventário, resolva a causa e conclua o cleanup pelo
fluxo responsável antes de reiniciar em uma nova raiz.

**Limite de integração.** [aggregate-gate.py](../../kit/certification/aggregate-gate.py)
avalia dois cenários em memória. A prova exige rejeição se forem cobrados os
contratos e runtime ausentes. Ela não produz certificado v4.
[preview.cjs](../../kit/release/preview.cjs) usa referências publicadas ou de
candidato no source. O piloto deve conciliar essas identidades com os commits
instalados e preservar a matriz integral exigida por
[context.cjs](../../kit/release/context.cjs), incluindo runtime, autenticação
de evidência e recertificação da árvore combinada do Release PR. O teste de
lock local não cobre falha parcial em infraestrutura ou backend persistente.

## Executar a prova original

Com Terraform 1.17.3, Git, Bash, jq e Python 3 com acesso público ao GitHub.

```sh
python3 experiments/dynamic-source/run.py --output ./evidence-dynamic-1.17.3
```

Com Terraform 1.6.6, repita a comparação legada em um diretório novo.

```sh
python3 experiments/dynamic-source/run.py --legacy-only --output ./evidence-legacy-1.6.6
```

Se o ambiente local impedir conexões ao GitHub, use cópias Git dos dois
repositórios com `--ecs-mirror <checkout-ou-espelho-ECS>` e
`--consumer-mirror <espelho-framework>`. O espelho do framework precisa
expor `refs/heads/poc/brownfield-external-consumer` no commit
`afd4d182d36f1bef06d1fce4e5c4d56fdf4035f5`. O executor registra o
transporte efetivamente usado e verifica commit e tree do módulo instalado.
O runner usa o provider integrado `terraform.io/builtin/terraform` e workspaces
temporários com backend local.

## Cenários

| Cenário | Observação esperada |
| --- | --- |
| Day 0 estável | Instalação limpa, contrato, plano idempotente e destroy |
| Day 0 candidato | Instalação limpa com o candidato fixado, contrato, plano idempotente e destroy |
| Day 2 com ref ausente | Init falha, state fica byte a byte intacto, restauração do estável e nova tentativa com SHA válido |
| Day 2 com troca apenas de ref | Plano sem mudanças, HCL e state preservados |
| Day 2 com alteração de capacidade | Plano de substituição forçada rejeitado pelo analisador. Plano normal com duas atualizações, apply com o mesmo binário aprovado, lineage e cinco IDs preservados, plano idempotente e destroy |
| Day 2 histórico com troca apenas de ref | v6.2.1 para o commit que introduziu a janela de manutenção padrão ao grupo de nós. O runner exige uma atualização in-place e confirma a mesma capacidade, os mesmos inputs de negócio e o mesmo HCL |
| Comparação legada | Day 0 de defaults e custom em cada revisão, Day 2 de defaults, Fargate, migração de v6.1.1 e consumidor externo fixado |

| Papel | Commit ECS | Tree SHA |
| --- | --- | --- |
| Estável v6.3.1 | `afb280745bc423bc07b5032e0f936b983d430fe3` | `ec96ef65b0d5f41c5ba9ee1ab1dd69c8f4ad41a3` |
| Candidato experimental | `7e2c444168a12fe3a18e28c1f24d67f2723828af` | `57df42f6b4857e960d8caaa03bf828e85af39dca` |
| Baseline histórica v6.2.1 | `1c1b16f8d3a75f46632a154a2abda26022aa6b1e` | `887d931123bcdd1975991240d53a9df9fab61e8b` |
| Candidata histórica com a mudança de janela de manutenção | `65cf32dc21790f16a023fcfdf5f31845f2aa39c2` | `d0d061ea6408b2f65564937ff20658af8f7e8fcc` |

O primeiro par de commits tem os mesmos arquivos HCL na raiz. Por isso, a troca de ref
isolada deve resultar em um plano sem mudanças. O cenário de atualização muda
também `desired_capacity` de 2 para 3 para verificar o apply do plano analisado
sobre recursos existentes.

No par histórico, a mudança posteriormente incorporada à v6.3.0 acrescenta `maintenance_window` ao input
persistido por `terraform_data.node_group`. O runner verifica a mudança no
JSON do plano, aplica o binário com o mesmo SHA-256 e verifica o valor no state.
O replay do mesmo par executa os scripts oficiais Day 0 e Day 2 a partir da
revisão fixa `7e2c444168a12fe3a18e28c1f24d67f2723828af`, com os módulos
selecionados por SHA completo. Os relatórios legados desse replay ficam em
`historical-legacy/`. O plano JSON complementar fica em
`historical-upgrade-plan.json`.

`dynamic-source.json` registra os SHAs do checkout, os hashes de lineage e IDs,
o serial, o inventário de endereços, o impacto e os hashes do plano. Os arquivos
`legacy-*.json` vêm dos scripts Day 0 e Day 2 do ECS executados sem alterações.
As observações têm escopo experimental. A política v4 continua usando o
executor e o fluxo de publicação existentes.

[consumer]: https://github.com/TomasAlric/terraform-module-release-please-poc/blob/afd4d182d36f1bef06d1fce4e5c4d56fdf4035f5/external-consumer/run-external-consumer.sh
[release]: https://github.com/hashicorp/terraform/releases/tag/v1.15.0
[docs]: https://developer.hashicorp.com/terraform/language/modules/configuration#source-and-version-expressions
[init]: https://developer.hashicorp.com/terraform/cli/commands/init
