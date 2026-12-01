# Adoção brownfield

## Inventariar antes de configurar

Execute no clone completo do módulo, com leitura Git e GitHub autorizada.

```bash
git fetch origin --tags
node "$KIT/kit/release/inventory.cjs" "$MODULE_REPOSITORY" "$TARGET_BRANCH"
node "$KIT/kit/release/inventory.cjs" "$MODULE_REPOSITORY" "$TARGET_BRANCH" "$PUBLISHED_TAG" "$GITHUB_SERVER" > /tmp/release-inventory.json
```

O inventário lista tags estáveis e outras referências, objetos Git, commits, árvores, GitHub Releases e IDs, Latest, branch de destino e default, changelogs, manifest existente, workflows ativos e commits de primeiro pai após a baseline escolhida. Leia os workflows identificados e confirme com os consumidores qual versão foi de fato distribuída. Investigue instalações manuais, integrações externas e workflows em outros repositórios que possam publicar. Confira a divergência entre as tags e as releases retornadas pela API.

A âncora proposta tem schema 1 em `.release/brownfield.json`. Revise e registre o nome do repositório, tag, versão, commit, árvore, ID da GitHub Release ou `null` e Latest observado. Confirme que a tag está no histórico de primeiro pai da branch. Inicialize `.release-please-manifest.json` com a versão real dessa tag e com o único pacote adotado. Preserve a convenção e o changelog existentes. Quando o changelog ainda não existe, registre a baseline no PR e deixe o Release Please iniciar as entradas futuras.

### Baselines com diferenças no legado

- **Somente tag.** A âncora aceita `kind: tag-only` depois de revisar a distribuição da tag, confirmar o objeto Git e obter 404 da API da GitHub Release exata. O ID fica `null`. As releases futuras seguem a certificação integral.
- **Latest diferente.** Registre o valor observado em `latest` e compare a tag exata com os consumidores. O kit confere essa observação enquanto a âncora manual for a baseline. Mudança posterior requer nova revisão se aquela baseline ainda estiver em uso.
- **Tag ausente ou fora do primeiro pai.** Resolva o limite do histórico com o mantenedor do módulo. Documente como os consumidores receberam aquela versão e deixe a publicação desativada até haver uma âncora verificável.
- **Baseline já certificada.** O kit confirma o objeto da tag, a release exata e o certificado publicado. As políticas históricas mantêm a semântica que vigorava no momento da publicação.

O Release Please pode usar tags como fallback quando uma GitHub Release não existe. O kit acrescenta a revisão da âncora e a verificação Git/API. Com a âncora válida, normalmente o corte já está completo. `bootstrap-sha` é um limite inicial de busca do motor quando ele ainda não encontrou uma release ou tag de origem. No kit, informe esse valor somente se o diagnóstico do motor indicar necessidade e registre o motivo. `last-release-sha` é recusado como override permanente. Mantenha o histórico de commits e as entradas anteriores do changelog.

## Preparar e ativar

1. Mantenha a certificação obrigatória que já existe durante a preparação. Instale configuração, âncora e preview por PR com `mode: preview` e compare a previsão às mudanças não publicadas. Execute a leitura local com as ferramentas do kit, a partir do clone do módulo.
2. Confirme o Environment, os nomes e identidades dos checks e a integração real da suíte. Faça a transição do publicador anterior de forma coordenada. Depois da verificação da primeira projeção, `mode: certify` permite preparar candidatas e abrir o Release PR com o publicador antigo suspenso.
3. Troque o caller de CI pelo gate novo após a configuração em `certify` estar na base. Registre no PR de adoção quais workflows mudaram e quais jobs e evidências passaram. Depois da validação da primeira proposta e do Environment, ative `mode: active` por PR. Revalide o Release PR na base atualizada antes da decisão do comitê.

Para previsão sem escrita após a configuração, use a revisão protegida e o checkout do módulo atualizado.

```bash
TRUSTED_BASE="$(git rev-parse "origin/$TARGET_BRANCH")" \
  node "$KIT/kit/release/workflow.cjs" preview
```

Em PR aberto do mesmo repositório, `preview.cjs NUMERO /tmp/preview.json` acrescenta as coordenadas do candidato e os três impactos. Use o mesmo `TRUSTED_BASE`. O comando local só lê Git e API.
