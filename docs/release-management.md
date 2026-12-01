# RUN & BUILD e comitê de lançamento

**Issue → PR de mudança → certificação → merge protegido → Release PR acumulativo → decisão do comitê → merge protegido → publicação.**

As labels organizam a fila. Use a mensagem de squash para informar o Release Please e associe a issue com `Closes #123` quando couber.

| Label | Tipo sugerido |
| --- | --- |
| `type: bug` | `fix:` quando corrige comportamento publicado |
| `type: fix` | `fix:` para correção compatível |
| `type: enhancement` | `feat:` quando acrescenta capacidade, `perf:` para desempenho |
| `type: documentation` | `docs:` quando muda apenas a documentação |

A configuração entregue inclui `fix`, `feat` e `perf`. Marque quebras com `!` ou rodapé `BREAKING CHANGE`. A mensagem efetiva pode divergir do PR se o integrador alterar o squash. O gate valida títulos convencionais nos tipos `fix`, `feat`, `perf`, `docs`, `test`, `chore`, `refactor` e `ci`. O acumulado considera os commits efetivamente integrados. [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/)

O comitê usa quinta-feira como rotina de decisão. Examine o changelog, a árvore combinada, o risco de upgrade, os testes e o cleanup. A decisão de merge dos PRs de mudança e do Release PR continua humana. Após aprovação e merge pelo fluxo protegido, o writer publica automaticamente a proposta certificada.

O Release PR incorpora as mudanças elegíveis já integradas na branch. Para adiar uma mudança, conserve-a fora da branch alvo. Se ela já entrou, trate a remoção explicitamente e recertifique a combinação. Um PATCH urgente sobre uma branch que já contém uma feature leva o incremento e conteúdo acumulados. Se for necessário distribuir só a correção, a equipe terá de decidir um processo de backport em outra árvore.
