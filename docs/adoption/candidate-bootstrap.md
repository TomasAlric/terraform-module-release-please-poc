# Transporte da candidata e migração da base protegida

## Causa observada no framework de referência

A [execução legada 50116207004](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/50116207004) terminou com `startup_failure`, sem jobs. A anotação do GitHub confirma a política padrão de repositórios públicos para `pull_request_target`. O [CI 50116211333](https://github.com/TomasAlric/terraform-module-release-please-poc/actions/runs/50116211333), em `pull_request`, confirmou a proposta `NONE`, aguardou a ref imutável e terminou com `Candidate unavailable or PR snapshot changed`. Os três jobs dependentes ficaram `skipped` e o gate obrigatório falhou por falta de certificação. O resultado independente de fixtures foi positivo. [Política oficial do evento](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target#default-policy-for-pull_request_target)

## Migração proposta

```mermaid
flowchart LR
    P["PR same-repo pronto para revisão"] --> CI["Terraform CI · leitura"]
    CI --> E["workflow_run · in_progress"]
    E --> T["Writer na branch padrão · API e objetos Git"]
    T --> R["Ref imutável da candidata"]
    R --> C["Contracts + Fresh + Upgrade"]
    C --> G["Terraform certification · política v4"]
    G --> A["Integração protegida · decisão separada"]
```

O receiver usa a versão do workflow e do código na branch padrão protegida. O processo verifica pela API o ID e o caminho do workflow fonte, a tentativa corrente, o repositório, a associação a um único PR aberto e pronto e a base e head publicados. Na leitura de Git, valida os dois pais do merge sintético, a árvore, a baseline, o plano de release e a política protegida. Reconfere metadados e estado do PR antes da gravação. A ref usa as coordenadas originais e é criada somente quando ausente, com correspondência exata do objeto em reexecuções.

`in_progress` permite preparar a referência enquanto a CI aguarda e cobre reruns. O evento de CI `completed` chegaria depois da espera. O receiver aceita dados de API e Git. Ele executa código da base protegida e preserva as permissões existentes. O caminho de candidata cria apenas a ref imutável e o comentário de pendência. A publicação continua a cargo do writer de release, que usa outra autorização. Eventos da release e pushes na main continuam só atualizando apresentação para PRs abertos. [Requisitos de `workflow_run`](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run)

Uma alteração de base, head ou metadados exige nova certificação. Se a tentativa antiga, a árvore obsoleta ou o Git divergente impedir a criação, o gate continua fail-closed. Uma fila de runner que ultrapasse a espera também deixa a tentativa reprovada. Reexecute os jobs no mesmo snapshot vigente depois que o receiver estiver disponível. A capacidade de fila para o writer e a CI é um item de validação hospedada do piloto.

## Bootstrap para instalações já protegidas

- Confirme se a branch padrão já tem um writer de candidata compatível. No framework de referência, os gatilhos existentes de push, relatório e reconciliação atualizam candidatos e comentários previamente conhecidos, com criação desabilitada. O dispatch existente de release usa outro contrato.
- O GitHub exige o receiver `workflow_run` na branch padrão. O diff de um PR sozinho não instala esse receiver. Quando o check obrigatório depende do único writer bloqueado, o fluxo de merge atual fica circular. Preserve o check e encaminhe ao responsável pela política GitHub a decisão sobre uma via confiável de bootstrap. O fluxo de revisão precisa comprovar a proveniência da candidata e todos os cenários do gate antes de integrar uma revisão. A validação de fixtures não substitui esse check.
- Para uma instalação corporativa nova, prepare o receiver na base confiável pelo processo de instalação aprovado. Valide um PR técnico de previsão NONE, uma candidata funcional isolada e uma tentativa obsoleta no ambiente aprovado. Confira os seis checks e autoria. A promoção ao uso obrigatório depende das aprovações do módulo.
- Depois de uma integração autorizada no framework, registre a revisão efetiva e sua árvore. Atualize o pin do laboratório em um PR separado, reexecute a matriz offline e solicite autorização de integração do laboratório. Preserve o modo supervisionado.

## Rollback

Reverta o receiver e os hashes vinculados à política v4 por uma mudança revisada na base protegida. Mantenha o gate, a leitura de evidência e as refs publicadas. Durante a interrupção do transporte, preserve o estado bloqueado da certificação até restabelecer um writer aprovado. Em caso de ref inconsistente, registre o objeto observado e encaminhe recuperação de governança. Uma publicação existente conserva a tag e o certificado.
