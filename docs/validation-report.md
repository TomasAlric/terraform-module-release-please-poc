# Validação e evidências

## Kit e módulo de referência

Execute `bash validation/check.sh`. A suíte valida os dois exports, recusa conflitos e diretórios existentes e instala o pacote central em um diretório novo. Os testes usam os scripts exportados, Git local e respostas de API isoladas. Cobrem tags e changelog brownfield, versão e publicador de outro módulo, preview e reconciliação, incremento, edição de metadados, PRs concorrentes, mudança de base com o mesmo head, ausência/origem de evidência, tentativa, árvore combinada, cleanup e falhas entre tag, release e asset.

Os 19 contratos Terraform usam o módulo `terraform_data`. Os jobs de instalação limpa e upgrade usam fontes Git remotas e verificam o checkout do consumidor, preservação de state, impacto, idempotência e cleanup. O CI da referência preserva o check `Terraform certification`. A certificação hospedada da ativação (run `46586626904`, tentativa `2`) registrou instalação limpa, upgrade e cleanup em Terraform 1.6.6. A verificação leu o artefato `15468460345` pelo ID e confirmou o digest no log do gate. O workflow após o merge (run `46615615219`) autenticou o writer no Environment e terminou sem proposta de release estável.

O dispatch fora de `main` (run `46637587659`) pulou o job `release`. O procedimento de verificação de credencial vazia está no [guia de credenciais](security-hardening.md). Faça o dispatch pelo caller do módulo e confira a etapa de credencial antes de habilitar a publicação.

EKS e ECS dependem dos workflows corporativos, escopos de leitura, Environment, testes reais, recursos autorizados e limpeza. Execute o [guia de integração](corporate-integration-guide.md) no módulo antes de declarar homologação.

## Histórico

O [inventário de releases da referência](evidence/reference-release-inventory.json) preserva o conteúdo e as datas do registro anterior. Relatórios, logs, tags e releases anteriores continuam em seus commits, PRs e execuções originais. As políticas de certificado anteriores continuam verificáveis de acordo com suas evidências publicadas.

Os relatórios anteriores estão na revisão `7ce5268ee31e7156ed5aa711074c6020aff2bbd8`. Use `git ls-tree -r --name-only 7ce5268 -- docs` e `git show 7ce5268:CAMINHO`. O SHA identifica o registro histórico. Consulte [auditoria](release-candidate-management.md) para conferir a release publicada.
