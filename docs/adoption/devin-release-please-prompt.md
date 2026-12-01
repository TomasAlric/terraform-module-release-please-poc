# Prompt operacional para o Devin

Você vai adotar a automação de releases Terraform de Containers Products em um módulo existente. Entregue diagnóstico, alterações revisáveis, validação e um PR pronto para o fluxo protegido do módulo. Use as decisões seguintes como premissas.

- Use Release Please 17.6.0 conforme o lockfile do kit. Mantenha um Release PR acumulativo por módulo e branch. O comitê humano decide os merges de lançamento. Após merge autorizado do Release PR, o fluxo publica automaticamente a proposta certificada.
- Mantenha o PAT `RELEASE_PLEASE_TOKEN` exclusivamente no Environment `release` do módulo, que deve ser restrito à branch alvo. Use as permissões mínimas já disponíveis. Preserve as revisões, os gates e as proteções existentes.
- Reutilize Terraform Test, TaaC, provisionamento, keep-cluster, destroy-only, Janitor e P4ALL quando aplicável. Use as esteiras e credenciais existentes.

## Contexto a preencher no ambiente privado

- URL do repositório do kit e SHA de adoção. Clone e confira esse SHA antes de exportar.
- Central compartilhada, por exemplo `example-org/reusable-workflows-containers-products`, e SHA do commit com o export central.
- Módulo alvo, por exemplo `example-org/modules-eks` ou `example-org/modules-ecs-cluster`, servidor/API GitHub e branch alvo.
- Workflows de release, testes e certificação existentes, arquivos, workflow IDs, jobs, checks efetivos, ID de integração e forma atual de rodar cleanup.
- Versão estável consumida, convenção da tag e caminho do pacote, registro de release e changelog.
- Environment `release`, login e ID numérico do PAT, regras da branch e identidades que podem decidir e realizar a integração.

Descubra esses valores pelo repositório, API e runbooks privados. Use credenciais sem exibi-las. Se uma decisão humana ou permissão externa for indispensável, continue as partes que puder e registre a pendência com quem pode resolvê-la.

## Diagnosticar

1. Leia as instruções e o código do módulo, preserve alterações locais e confirme a branch remota. Inspecione os workflows, rulesets, mecanismos de merge, responsáveis, consumidores e publicadores concorrentes.
2. Faça `git fetch origin --tags` no clone do módulo. No kit, rode `npm ci --ignore-scripts --no-audit --no-fund` em `kit/release`. Faça `node "$KIT/kit/release/inventory.cjs" "$MODULE" "$BRANCH"` e repita com a tag e o servidor. Confirme commits, árvores, IDs, convenção, Latest, changelog e histórico ainda não publicado. Registre se a baseline tem só tag ou diverge de Latest e revise a âncora com o responsável.
3. Mapeie cada passo da [integração EKS/ECS](../corporate-integration-guide.md) ao workflow, job, inputs e saída reais. Encontre o caminho de contratos, instalação limpa, upgrade no mesmo state, verificação do plano, runtime e cleanup. Identifique quem fornece os artefatos e como verificar tentativa e revisão. Em execução externa já existente, mapeie a API de run e os IDs dos artefatos de origem.

## Implementar por PR

4. Execute `python3 "$KIT/kit/export.py" central --preview --output CAMINHO` e a variante `module`, com `--against CLONE` quando útil. Exporte para diretórios novos. Introduza apenas os componentes listados em [instalação](install.md). Preserve todos os arquivos Terraform, testes de consumidor, changelog, manifest e histórico do destino. Se já houver nomes de workflow ou Release Please, faça o merge revisado de cada conflito.
5. Use o inventário para preencher `.release/brownfield.json` com schema 1. Ajuste o manifest para a versão publicada real e preserve a convenção em `release-please-config.json`. Use `bootstrap-sha` somente quando o diagnóstico justificar. Preserve o histórico anterior e registre qualquer bloqueio para baseline verificável.
6. Preencha `.release/installation.json` com schema 1. Defina host, branch, pacote, tag, changelog, `publisher`, `kit`, `ci`, adaptador, Terraform, matriz e caminhos de política. Comece com `mode: preview`. Fixe revisão e referências `uses`, confirme os nomes de workflow para `workflow_run` e o nome real de `Terraform certification`. Para central privada, mantenha o compartilhamento com o módulo e use leitura dedicada `KIT_READ_TOKEN` no checkout do reusable. Passe `RELEASE_PLEASE_TOKEN` por nome e declare Environment somente no writer.
7. Conecte um executor `.release/tests/run-eks.sh` ou `.release/tests/run-ecs.sh`, executável, à esteira existente. O adaptador chama `EXECUTOR REQUEST_JSON SCENARIO REPORT_JSON`. Para cada job, envie `request` de `prepare-candidate`, vincule commit e árvore, leia a candidata da fonte Git remota e exponha o array `reports`. Conecte cada status e array ao mapa `CERTIFICATION_RESULTS.jobs`. Em reusable corporativo, use o nome da API de jobs na matriz. Copie o contrato do guia para o executor, incluindo `producer`, revisão instalada, lineage, plan antes de apply, IDs preservados, runtime, idempotência e cleanup. Execute destroy-only ou verifique o Janitor existente. Para keep-cluster, aplique a retenção autorizada descrita no contrato e exija destruição no Release PR.
8. Gere `.release/ci-policy.json` com `node "$KIT/kit/release/policy.cjs" generate SHA`, incluindo os blobs dos callers, suíte e executores. Revise as mudanças de texto e hashes e execute `policy.cjs check SHA` após preparar o commit da política. Use base protegida para ferramentas confiáveis e dados Git do candidato para Terraform. Preserve o nome do check exigido e mantenha revisão independente nas alterações sensíveis.

## Validar e ativar

9. Execute o diagnóstico e o preview local em modo sem escrita. Com `TRUSTED_BASE="$(git rev-parse "origin/$BRANCH")"`, rode `node "$KIT/kit/release/workflow.cjs" preview` no clone do módulo. Confira a versão, commits e notas. Exercite um PR com `node "$KIT/kit/release/preview.cjs" NUMERO /tmp/preview.json`. Valide PATCH, MINOR, MAJOR, NONE, PRs concorrentes, edição de metadados e a troca de base. Confira que a evidência obsoleta bloqueia o gate e que a RC mantém alvo imutável.
10. Valide no host real o checkout da central, a resolução do Environment, o PAT ausente/vazio, a identidade e a restrição de branch. Confirme os grants e o check real. Transicione o publicador anterior antes da primeira operação de escritura. Em `mode: certify`, rode a matriz real e prepare a primeira proposta preservando GitHub Releases e tags estáveis.
11. Registre a certificação da árvore combinada, resultados e links. Distinga os checks implementados dos executados. Depois que a configuração, credenciais, teste e proposta estiverem revisáveis, prepare a ativação do módulo em `mode: active` por PR. Aguarde a decisão humana de integração. A primeira release segue o merge autorizado do Release PR pelo fluxo protegido. A aprovação dos testes apenas informa essa decisão.
12. Audite a release com `python3 "$KIT/kit/release/audit-release.py" "$TAG" --repository "$MODULE" --host "$GITHUB_HOST"`. Confirme SHA, árvore, certificado, tag anotada e IDs. Registre uma pendência específica quando a primeira publicação ainda depender do comitê.

## Operar e recuperar

Atualize PRs concorrentes quando a base ou a versão estável mudar. Revalide metadados e tente de novo a certificação integral quando necessário. Durante a janela de edição explicada em [preview](../release-version-preview.md), aguarde o check da edição antes de integrar.

Um PATCH urgente acumula as mudanças elegíveis que já estão na branch alvo. Se for preciso lançar outra árvore, encaminhe a decisão de backport ao time. Em falha após tag, release ou upload, consulte [recuperação](../release-candidate-management.md). Preserve bytes e hashes e use a mesma autorização. Para recovery dispatch, use `recovery_run_id` e `recovery_attempt` originais. Para suspender o fluxo, desative o caller ou use `mode: disabled`, preserve o histórico e rotacione o PAT no Environment.

## Entregar

Informe PRs, SHAs do kit, da central e do módulo, arquivos modificados e revisão dos callers. Anexe inventário da baseline e evidências de histórico preservado, execuções, tentativas, IDs, resultados de teste, origem e cleanup. Registre onde o gate vincula a proposta à publicação e o estado da primeira release. Liste as pendências com ação e quem deve resolvê-las. Prossiga com diagnóstico, implementação, correções e preparação de PRs sem pedir confirmação para passos rotineiros. Preserve a decisão humana de integrar e lançar.
