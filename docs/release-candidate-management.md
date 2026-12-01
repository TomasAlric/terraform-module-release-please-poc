# Auditoria, recuperação e desativação

A autorização confere Release PR, autor esperado, ruleset, SHA do squash, manifest, notas e árvore combinada. Ela compara a revisão da política e valida run, tentativa, jobs, check de Actions e marcador do gate. O relatório é obtido pelo ID do artefato e conferido com o SHA-256 do log do job confiável. A proposta aprovada guarda a versão, a árvore e as identidades. O digest na tag anotada vincula a tag ao conteúdo da proposta.

A publicação tem três etapas independentes. Uma tag pode estar disponível via Git antes da GitHub Release ou do certificado.

| Estado observado | Recuperação |
| --- | --- |
| Nenhuma tag | Reexecute a autorização e o writer no alvo protegido. |
| Tag anotada sem Release | Confirme o alvo e o digest. Reexecute a mesma proposta para criar a GitHub Release. |
| Release sem certificado | Confirme tag, autor, corpo, destino e ID da release. Reexecute para subir `certification.json`. |
| Release completa | O writer confirma a identidade, o ID e os bytes do certificado e reconcilia as labels. |
| Divergência | Interrompa as escritas. Encaminhe os IDs, commits, digest e diferenças ao responsável pelo módulo. |

Se a execução de publicação falhar, preserve o run da certificação e o artefato da proposta. Reexecute o job que falhou ou rode `release-please.yml` na branch alvo com `recovery_run_id` e `recovery_attempt` originais. O autorizador verifica novamente a tentativa exata e a tag existente impede escrita com uma proposta diferente. Uma tentativa que terminou depois do merge não pode substituí-la. Se as evidências expiraram, registre a pendência para revisão independente e preserve os objetos publicados. A recuperação não faz force-push nem substitui assets divergentes.

```bash
python3 "$KIT/kit/release/audit-release.py" "$TAG" \
  --repository "$MODULE_REPOSITORY" --host "$GITHUB_HOST"
```

Para pacote em subdiretório ou changelog distinto, passe `--package` e `--changelog`. A auditoria lê certificados de várias políticas e confirma a tag conforme a política da release. Para releases anteriores a certificados, use somente um inventário histórico revisado e os logs genuínos. Preserve datas e digests.

Para suspender a operação, ajuste `mode: disabled` por PR e desative o caller de publicação do módulo se a equipe precisar interromper execuções de imediato. Preserve a configuração e evidências para recuperação. Revogue ou rotacione o PAT conforme o processo existente. Confira trabalhos em execução antes de reativar para manter um único publicador. Para suspender também a criação de candidatas, restabeleça primeiro a certificação anterior pelo fluxo protegido e depois desative o caller de candidatas.
