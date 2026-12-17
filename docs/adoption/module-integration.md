# Integração de um módulo Terraform ECS ou EKS

Comece pelo [guia de instalação da central](install.md). Fixe a revisão usada e exporte os arquivos de módulo em um diretório novo. Use a prévia para conferir os conflitos e aplique as alterações por PR. Trabalhe em modo `preview` até validar os checks, as identidades e os casos de falha do pacote.

## Componentes e responsáveis

| Componente | Central | Módulo consumidor |
| --- | --- | --- |
| Contratos e mocks | Interface do job e verificação do relatório da tentativa | Configurações de contrato, inputs representativos, providers, JUnit e faixa de compatibilidade |
| Contrato e plano estruturado | [Leitores informativos](structured-review.md), verificador de artefato e agregador | Classificação semântica, allowlist, endereços críticos e política de operações |
| Greenfield | Envelope de execução e evidência do adaptador | Executa instalação da candidata em ambiente limpo e valida invariantes |
| Brownfield | Envelope, política de gate e associação à referência imutável | Instala a estável, planeja o upgrade, preserva state e identidade e destrói o ambiente ao final |
| Source dinâmico | [Exemplo reproduzível](https://github.com/TomasAlric/terraform-module-release-please-poc/blob/8a804bd3ac83b182ffa04fc38e35b5cb58dfbc39/experiments/dynamic-source/GUIDE.md) para o consumidor de teste | Define inputs, providers e lockfile. Modela explicitamente as migrações que exigem outro HCL |
| Comentário e preview | Renderer opcional e Release Please fixado | Apresenta revisão, impacto, evidência vigente e decisão pendente |
| Certificação e publicação acumuladas | Gate v4, proposta imutável e writer idempotente | Seleção de lote, aprovações, proteção da branch e identidade do ambiente |

1. **Inventarie a estável.** Confirme tag, commit, árvore, manifest e GitHub Release. Adote somente a baseline revisada. Preserve o mínimo declarado pelo módulo. Um wrapper compatível com versões anteriores pode usar Terraform 1.17 no consumidor de certificação e continuar validado na matriz de runtimes suportados.
2. **Configure os contratos.** Rode casos offline com credenciais removidas, providers simulados, negativos e JUnit. Verifique quantidade, nome e resultado de cada caso obrigatório. Execute validação de formato, ausência de testes e skip inesperado.
3. **Integre a suíte existente sob demanda.** Implemente `.release/adapters/ecs.sh` ou `.release/adapters/eks.sh` como entrada para o executor do módulo. Use a matriz revisada para parâmetros e relatórios. Mantenha os detalhes de runtime, infraestrutura efêmera, state e cleanup no ambiente de destino. Em ECS, valide invariantes de capacidade e identidade exigidas pelo pacote. Em EKS, defina invariantes de cluster, componentes e workloads conforme os testes de runtime aprovados.
4. **Prove continuidade no upgrade.** Salve o plano e calcule o digest no ambiente autorizado. Confira a origem, a árvore verificada pelo init, o lockfile e os IDs críticos. Aplique exatamente o mesmo plano quando aprovado. Verifique idempotência e cleanup. Uma falha intermediária deve deixar a execução recuperável pelos mecanismos existentes. Para uma migração legítima de consumidor, defina a sequência no adaptador e mantenha a alternativa compatível com o runtime antigo.
5. **Proteja o fluxo acumulativo.** Certifique PRs selecionados e a árvore atual do Release PR. Uma proposta alterada deve invalidar a evidência anterior. Configure Conventional Commits, revisão por CODEOWNERS onde aplicável e decisão pelo comitê. Só avalie publicação depois de provar a equivalência da árvore certificada e integrada. [Modelos de publicação](publication-transition.md)

## Aceite do piloto

Faça uma instalação limpa e um upgrade representativo. Inclua um contrato negativo, uma combinação inválida de mudanças e uma recuperação parcial em fixture. Confirme que execução de código de PR, credenciais de certificação e writer estão segregados. Registre os checks com IDs de execução e a configuração corporativa em canais internos. O [laboratório ECS](https://github.com/TomasAlric/containers-modules-ecs-lab/releases/tag/v1.1.0) fornece evidência de cluster vazio. A cobertura com workloads depende do módulo e dos testes de runtime.

O [procedimento de migração da candidata](candidate-bootstrap.md) descreve a separação entre CI de leitura, writer da candidata e writer de release. Na adoção gradual, valide primeiro as fixtures e o modo de preview. A transição para a CI obrigatória exige um writer confiável na branch padrão e uma candidata verificável para cada revisão.
