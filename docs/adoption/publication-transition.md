# Transição entre o merge e a publicação

Uma branch protegida pode conter a atualização do manifest antes de a tag existir. Separe a observação dessa transição da autorização de escrita. O módulo de observação exportado, `kit/release/publication-state.cjs`, só faz leituras e integra o autorizador específico do consumidor para conferir o candidato acumulado. A ausência da tag por si só nunca autoriza contornar o gate.

| Estado | Condição observada | Tratamento |
| --- | --- | --- |
| `published` | Tag, baseline aprovada ou certificado, GitHub Release e Latest consistentes | Previsão e reconciliação normais |
| `awaiting-publication` | Merge squash da proposta canônica, árvore prevista e evidência exata comprovadas. Tag e release novas ausentes. Latest ainda aponta para a estável anterior | Registrar espera. Suspender reconciliação e previsão sem recorrer a uma versão antiga |
| `missing-tag` | Tag e release ausentes sem integração de release elegível | Falhar. Investigar manifest e merge |
| `divergent` | Identidades, refs, Latest, árvore, certificado ou notas incompatíveis | Falhar. Preservar o diagnóstico e bloquear publicação |
| `recovery-required` | Objeto parcial válido e vinculado à proposta, como tag anotada sem Release ou Release sem certificado | Falhar na reconciliação. Recuperar pelo gate já aprovado |
| `invalid-evidence` | Certificação ausente, expirada ou inválida | Falhar. Revalidar a tentativa e origem |

Erros de transporte, acesso ou Git continuam sendo falhas. Um artefato parcial com atribuição diferente da proposta não entra no caminho de recuperação. A espera exige que a referência nova esteja ausente tanto na API quanto no Git. O módulo informativo não substitui as guardas do writer.

## Dispatch supervisionado e publish após merge

| Aspecto | Dispatch supervisionado homologado no laboratório | Publish após merge, proposta para piloto |
| --- | --- | --- |
| Decisão humana | Merge protegido e dispatch explícito com coordenadas | Merge do Release PR por uma identidade autorizada, com aprovação vigente |
| Disparo | `workflow_dispatch` do owner na branch protegida | `push` na branch protegida, consulta da associação commit/PR e validação da alteração de manifest |
| Evidência | Run/tentativa explícitos, cabeça, base, árvore e metadados vinculados | O mesmo gate identifica a tentativa válida do Release PR integrado e passa uma proposta selada ao writer |
| Merge de feature | Reconciliar a proposta acumulada | Reconciliar a proposta acumulada, sem release |
| Recuperação | Nova tentativa com as coordenadas exatas, com leituras idempotentes das referências e do certificado | Mesma política, com chave idempotente por versão e árvore. Preservar dispatch de recuperação com aprovação quando necessário |

O reusable workflow central já separa autorização e writer e aceita o evento `push` em modo `active`. O delta futuro no laboratório é pequeno. A implementação pode tirar o dispatch do caminho feliz e chamar o mesmo gate e writer quando o evento protegido comprovar a integração exata. A mudança precisa ser habilitada por uma decisão explícita de cada instalação. Não vincule publicação privilegiada a código da cabeça de um PR. [Associação de commits a PRs](https://docs.github.com/en/rest/commits/commits#list-pull-requests-associated-with-a-commit) · [Reusable workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)

A fase de leitura confirma a branch, o merge real, o autor autorizado pelas regras, os checks, metadados, árvore, stable anterior, digest e tentativa de certificação. A fase de escrita reconfirma o tip e consome somente a proposta exata. Execução fora de ordem, evidência expirada ou alterada, branches ambíguas ou partials divergentes bloqueiam. A identificação de um candidato em espera e a recuperação idempotente do writer são cobertas por fixtures. O laboratório mantém o dispatch supervisionado sem ativação automática nesta rodada.

Quando o comitê quiser usar o merge como decisão única, configure a governança corporativa para que o merge só seja possível após as aprovações e o gate da árvore acumulada. Se o ambiente de release tiver revisão independente obrigatória, preserve-a ou reavalie-a pelo processo vigente. O desenho evita duplicar a mesma decisão apenas por conveniência operacional.
