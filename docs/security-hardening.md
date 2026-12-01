# Credenciais, Environment e revisão

O módulo guarda `RELEASE_PLEASE_TOKEN` exclusivamente no Environment `release`. Restrinja o Environment à branch alvo. O caller passa o segredo pelo nome e o reusable declara `environment: release` apenas no job writer. O segredo é resolvido no Environment do chamador. `required: true` verifica a passagem e o runner verifica conteúdo vazio e identidade. Confirme esse comportamento no host de destino com a configuração do time. [Reusable workflows no GitHub](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)

O publicador usa Contents write para tags, branches, release e asset, Pull requests write para abrir e editar a proposta e Issues write para atualizar as labels da release. Configure o PAT para o repositório consumidor e mantenha o login e ID esperados revisados. O writer consulta `/user` e a permissão de acesso ao repositório antes de escrever. A autenticação e o acesso de repositório são verificáveis sem imprimir o token. A API de cada escrita aplica o escopo da credencial.

Os jobs de autorização e de leitura das evidências usam o `GITHUB_TOKEN` do consumidor com Contents, Actions, Checks e Pull requests read conforme necessário. Os jobs de criação de candidatas e comentários têm os grants locais de Contents, Issues e Pull requests nos limites do caller. A certificação e os adaptadores ficam fora do Environment de publicação.

## Central privada

Autorize o compartilhamento de actions e reusable workflows nas configurações de Actions da central e permita seu uso no módulo. A action composta compartilhada é disponibilizada pelo GitHub no contexto do runner. A autorização para consumir a action ou workflow é distinta da autorização para fazer checkout Git da central. Para o checkout explícito da central privada pelo reusable de publicação, use `kit_private: true` e passe `KIT_READ_TOKEN` pelo nome. Configure essa credencial separada com Contents read na central, somente nos callers protegidos de publicação. Em central pública, use `kit_private: false` e retire o mapeamento do token de leitura. [Compartilhamento de ações e workflows](https://docs.github.com/en/actions/sharing-automations/sharing-actions-and-workflows-with-your-organization)

## Fronteiras e operação

Use revisão independente e CODEOWNERS para mudanças em callers, código da central, configurações, política, adaptadores ou evidências. Essa é a orientação S7. Preserve o ruleset existente. Confirme por API o nome efetivo do check depois de introduzir `workflow_call`. O gate local do caller mantém `Terraform certification` sem prefixo de reusable. Jobs movidos para reusables podem ganhar nomes compostos.

Execute apenas código da base protegida ou da revisão central fixa em `pull_request_target`, no relatório final e na autorização. Use dados de PR como entrada. Confirme que o executor corporativo aplica o seu controle de acesso ao avaliar Terraform da árvore proposta. Para exercitar o guard de credencial vazia em uma instalação ativa, faça dispatch de `release-please.yml` na própria branch alvo com `test_missing_token=true`. O fluxo entrega valor vazio à etapa de autenticação, que falha antes de escrever. O teste preserva o segredo cadastrado. Um dispatch do mesmo caller fora da branch alvo deve deixar o job de publicação em `skipped`. O guard do reusable bloqueia publicação se a branch, o evento, o modo ou a identidade não correspondem.

A implementação entregue usa o serviço de artefatos imutáveis das actions v4. Em hosts self-managed, confirme a disponibilidade desse serviço, dos endpoints de rulesets, do mesmo check de Actions e da passagem do Environment antes da ativação.
