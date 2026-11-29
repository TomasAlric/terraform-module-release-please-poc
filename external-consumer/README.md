# Consumidor Externo — POC 02 (`poc/brownfield-external-consumer`)

Esta branch isolada (`poc/brownfield-external-consumer`) no repositório `TomasAlric/terraform-module-release-please-poc` implementa o consumidor externo real utilizado na **POC 02 (H50 — Cross-Repository Consumer)** para certificar upgrades do módulo [`TomasAlric/abc-modules-ecs-cluster`](https://github.com/TomasAlric/abc-modules-ecs-cluster).

## Garantias de Isolamento

1. **Preservação da POC 01**: Esta branch **não** é integrada à `main` de `TomasAlric/terraform-module-release-please-poc` e não modifica tags, releases, manifest, rulesets, secrets ou environments da POC 01.
2. **Consumo Remoto Real via Git**: `external-consumer/main.tf` e `external-consumer/run-external-consumer.sh` consomem o módulo exclusivamente via `git::https://github.com/TomasAlric/abc-modules-ecs-cluster.git?ref=<REF>`, validando `.terraform/modules/modules.json`, o hash da árvore Git baixada (`HEAD^{tree}`), a continuidade do mesmo `terraform.tfstate` (`lineage`), a preservação dos IDs dos recursos críticos (`ecs_cluster`, `capacity_provider`, `consumer_workload_marker`), a idempotência pós-upgrade e o cleanup completo (`destroy`).
