# Instalação e política revisável

## Conteúdo dos exports

O comando `python3 kit/export.py central|module --preview --output CAMINHO` lista os nomes completos. `--against CLONE` retorna erro ao encontrar conflito, inclusive symlinks. Copie as alterações revisadas a partir do diretório de export. O módulo de referência, seus testes e seu histórico ficam fora dos dois conjuntos.

| Export | Arquivos |
| --- | --- |
| `central` | `.github/actions/load-terraform-release/action.yml`, `.github/workflows/terraform-release.yml`, `kit/release/` com biblioteca/lockfile, preview, baseline, inventário, candidato, comentários, verificação, publicação e auditoria, `kit/certification/`, `kit/adapters/run.sh` e utilitários opcionais de [revisão estruturada](structured-review.md) em `kit/review/`. |
| `module` | Quatro callers em `.github/workflows/`, `.release/installation.json`, dois adaptadores em `.release/adapters/`, exemplos de âncora e manifest e `release-please-config.json`. O export deixa a revisão central, a identidade e a versão a preencher. |

Fixe cada `uses` central e `kit_revision` no SHA publicado da central. Os nomes exibidos `Terraform CI` e `Terraform Release` correspondem aos gatilhos `workflow_run` dos templates. Ajuste os filtros, os guards e o input `target_branch` ao adotar uma branch diferente. Se o workflow novo ainda estiver sem ID, registre primeiro o arquivo em modo somente leitura pelo fluxo revisado e consulte a API de Actions antes de ativar. Preserve o nome efetivo do check obrigatório e seu ID de integração.

## Configurar o módulo

- `github` indica repositório, servidor, REST e GraphQL do módulo. `branch`, `package_path`, `tag` e `changelog_path` concordam com `release-please-config.json`. Para subdiretório, use um pacote e a fonte Git com `//caminho`. Inclua em `release_files` somente os README, `versions.tf`, templates e metadados que o Release Please pode alterar.
- `publisher` contém o login e ID numérico esperado do PAT. `environment` usa `release`. `merge_actor_ids` pode restringir os autores da integração se o módulo já adotar essa regra.
- `ci` fixa o ID e caminho do workflow, os nomes efetivos de preparação e gate, o ID da integração, o autor do comentário e o prefixo de artefatos. O gate publica `gate-report.json` em `<prefixo>-<run_id>-<tentativa>`.
- `certification` fixa adaptador, Terraform, revisão da suíte, matriz, caminhos de política e a autorização de retenção. A matriz referencia os nomes efetivos dos jobs.
- `mode` tem quatro valores. `preview` calcula previsões sem criar tags ou releases. `certify` prepara candidatas, executa a matriz e permite reconciliar a primeira proposta no Environment. `active` habilita a publicação após merge protegido. `disabled` suspende a publicação estável e a reconciliação da proposta. A CI continua usando as referências de teste.

Instale ou confirme as duas labels do mecanismo de release, `autorelease: pending` e `autorelease: tagged`. Reutilize as labels de trabalho do módulo. Defina título e corpo do PR como fonte da mensagem de squash e revise a mensagem efetiva na integração.

## CI_POLICY

Inclua nos caminhos protegidos a configuração, os callers, os adaptadores, os executores e a suíte de certificação que você controla. Em workflows centrais, incremente `kit_revision` e altere os `uses` juntos. Em workflows externos existentes, fixe a revisão do executor e liste as evidências exigidas. Gere os hashes a partir de um commit de instalação já revisável.

```bash
# Execute no clone do módulo depois de criar o commit com a configuração e os callers.
node "$KIT/kit/release/policy.cjs" generate "$(git rev-parse HEAD)" > .release/ci-policy.json
git diff -- .release/ci-policy.json
git add .release/ci-policy.json
git commit -m "ci: record reviewed certification policy"
node "$KIT/kit/release/policy.cjs" check "$(git rev-parse HEAD)"
```

Revise o diff de conteúdo e o de hashes no mesmo PR. O gate parte da política da base protegida e o autorizador compara os blobs da integração com essa política. Atualize a revisão da suíte após mudanças legítimas nos testes e consulte a política histórica somente para aquelas releases.

## Eventual mudança de nome

Planeje o rename com o owner e com os mantenedores dos consumidores. Inventarie `uses:`, action references, `git::` e URLs de módulos, integrações, webhooks, PAT e escopo do repositório, automações e referências em regras. Identifique que certificados antigos gravam o nome original. Preserve o vínculo às evidências e planeje a atualização dos consumidores antes da data de corte. Revalide os redirects e os pins por SHA, principalmente as referências de Actions. Mantenha o endereço de origem como referência técnica até haver decisão explícita.

## Validação antes da ativação

Rode `bash validation/check.sh` no clone confiável para verificar exports exatos, compatibilidade de configuração, recuperação e proteção da proposta. Use o check hosted de revisão estruturada para o formato JSON do Terraform 1.17. Confira o [guia do módulo consumidor](module-integration.md), a [revisão estruturada](structured-review.md) e o [modelo de transição da publicação](publication-transition.md).

Comece com a revisão fixa em `preview`. O piloto seguinte deve validar a certificação real e o comportamento do writer com as regras existentes. O módulo de observação distingue espera certificada, publicação incompleta e divergência. Habilite o modo ativo somente por decisão da instalação.

### Sequência para instalar ou migrar o writer da candidata

O template atualizado usa `workflow_run` no início da `Terraform CI`. Leia o [procedimento de bootstrap e rollback](candidate-bootstrap.md) antes de instalar os callers em um repositório que já exija o check de certificação. A configuração protegida vincula workflow, check e tentativa. Confira os nomes e IDs efetivos antes de ativar o modo de certificação.
