# Certificação de instalação e upgrade

A suíte instala a candidata por uma fonte Git remota e confere a revisão e a árvore efetivamente baixadas. No upgrade, instala primeiro a versão estável real em um consumidor isolado, preserva o mesmo state e troca a fonte para a candidata. O plan vem antes do apply. O resultado inclui IDs críticos, lineage, idempotência e o destino dos recursos.

Use `kit/certification/analyze-plan.py --plan-json PLAN --critical-address ENDERECO --output-json RELATORIO` para reaproveitar a classificação de ações. Passe cada endereço crítico conhecido pelo módulo. O gate rejeita substituição ou remoção não autorizada também quando a previsão é MAJOR. A política do módulo deve confirmar seus contratos e a preservação de recursos no state e no runtime.

A matriz testa a árvore de cada PR e a árvore combinada do Release PR. Sucesso dos PRs isolados não autoriza a combinação. O teste usa fonte local apenas quando o cenário estiver explicitamente limitado a esse escopo. Para o contrato externo, registre a origem baixada e verificada. Veja o [contrato dos adaptadores](corporate-integration-guide.md).
