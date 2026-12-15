# Containers Products · proposta de decisão V2

**Decisão recomendada.** Levar primeiro os testes de contrato, mocks, negativos e JUnit. Pilotar a apresentação compacta e depois o consumidor parametrizado, cada um com reversão independente. Manter a autorização determinística e as responsabilidades humanas. [Resultados e limitações](certification-evolution.md).

## Onde decidir

1. A issue identifica a mudança. A feature branch pode usar a experimentação manual já disponível. O Feature PR dispara testes e certifica a candidata identificada por base, head, árvore de teste e metadados. A instalação manual prévia é dispensável.
2. Greenfield instala a candidata em ambiente novo. Brownfield cria sua própria baseline oficial, prova idempotência inicial, troca para a candidata e aplica exclusivamente o binário aprovado após análise. Nos dois casos conferir contratos, runtime obrigatório, idempotência e destinação final. Falha ou evidência incompleta impede aprovação.
3. Release Please define a previsão individual e acumulada. Base, stable, head, título, descrição ou tentativa alterados exigem reavaliar a identidade e invalidar resultado incompatível. O comentário orienta o revisor. A autorização usa o gate autenticado e as regras vigentes.
4. O comitê seleciona as mudanças da semana antes de incorporá-las à base da release. A seleção continua sujeita às revisões exigidas. Uma vez integrada, a mudança participa da proposta acumulada. O Release PR certifica sua própria árvore combinada. Em urgência, conferir quais commits já integram a base antes de aceitar a proposta separada pelo procedimento vigente. Uma previsão individual não isola automaticamente uma correção.
5. Com decisão humana e autorizações válidas, manter a publicação, changelog e notas pelo mecanismo existente. IA, se autorizada, apresenta hipóteses separadas que o CODEOWNER pode descartar. Preservar o fluxo manual, o monitoramento e as etapas posteriores.

## Runbook de piloto e reversão

### 1. Inventariar e separar responsabilidades

Registrar a versão instalada, manifest, última tag estável, release, commit e árvore, prova de adoção brownfield, política aprovada, versão mínima e configurações de CI de cada módulo. Conferir repositório de origem, runner, permissões, lockfile, proteção dos writers e quem pode revisar. Em caso de divergência de baseline, parar a ativação e reconciliar a identidade pelo processo vigente.

| Local | Incremento revisável | Evitar |
| --- | --- | --- |
| Central compartilhada | Exportar o conjunto de [kit/export.py](../kit/export.py). Revisar o delta de `kit/release/compact-comment.cjs`, a lista central e os testes em `kit/release/tests` e `validation/check.sh`. Manter o mesmo `upsert`, motor Release Please, verificador, gate e analisador. | Duplicar o renderer, consumir branch móvel ou executar código de PR com autorização de escrita |
| Módulo | Comparar templates de `kit/templates/module` com as instalações existentes. Configurar apenas o adapter específico, perfis de inputs, catálogo de IDs, cenários, suite, versão de CLI de testes, runtime, revisão fixa do kit e identidade do CI conforme o módulo. | Sobrescrever manifest, inventário, workflows, proteções ou configurações de autenticação |
| Consumidor brownfield | Extrair apenas a ideia de `const` e a seleção antes do init do [exemplo](../experiments/dynamic-source/GUIDE.md). Incorporá-las no gerador de configuração do executor autorizado. | Levar SHAs do laboratório, origem pessoal, pedido histórico, injeção de falhas ou matriz reduzida |
| Validação | Reutilizar testes, logs, summaries, JUnit e artefatos obrigatórios já previstos. A retenção de logs de 30 dias atende à leitura pelo time se disponível. | Usar o texto do comentário como certificado ou criar outro armazenamento |

Inspecionar os exports em diretório temporário, sem instalar automaticamente. O segundo comando de prévia sinaliza colisões em módulos já instalados. Usar o diff para revisão.

```sh
tmp=$(mktemp -d)
python3 kit/export.py central --output "$tmp/central" --preview
python3 kit/export.py module --output "$tmp/templates" --against "$MODULE_DIR" --preview
bash validation/check.sh
```

### 2. Homologar uma mudança por vez

- Em um módulo brownfield com histórico confiável, executar a matriz original do consumidor e a CLI de testes isoladamente. Integrar primeiro fixtures de mocks, negativos e JUnit. Confirmar a exigência de runtime real nos cenários aplicáveis.
- Gerar o novo comentário em summary somente leitura e comparar com a execução oficial. Exercitar duas propostas concorrentes, reexecução, cancelamento, mudança de stable, alteração de metadados sem novo head, falha de limpeza e substituição crítica. Aguardar revisão da integração na central e da revisão protegida pelo processo normal. Só então selecionar o renderer no writer autorizado. Conservar publicação e apresentação independentes.
- No piloto do consumidor, usar as identidades de stable e candidata do pedido confiável. Verificar reconciliação de tag, SHA e árvore, lockfile e conteúdo baixado. Provar a equivalência de decisão e de impacto em states separados entre o executor instalado e a opção nova. Comparar lineage e IDs dentro de cada upgrade. Mudanças de interface usam a migração revisada desde o início.
- Validar no ambiente autorizado com os testes de infraestrutura, mecanismos efêmeros, backend persistente, bloqueio de state, política de plano, retenção e limpeza existentes. Exercitar recuperação de apply parcial e destruição interrompida. Confirmar inventário vazio ou retenção explicitamente autorizada para o cenário. Recertificar integralmente a proposta acumulada antes de qualquer publicação.
- IA é independente. Submeter o [checklist de processamento e permissões](review-options.md) e um conjunto de exemplos sem dados sensíveis ao responsável. Exigir comparação humana e permissão explícita antes de enviar contexto.

### 3. Interromper e reverter

Divergência de identidade, perda de cobertura, troca de plano, proteção ausente ou decisão distinta fecha o piloto sem aprovação. Desligar a seleção dinâmica para execuções novas. Preservar state e locks sob responsabilidade do executor original da tentativa. Recuperar o ambiente e verificar cleanup antes de testar novamente em raiz nova. Para apresentação, voltar à revisão anterior da central, atualizar o comentário pelo mesmo marcador e invalidar resultados obsoletos. Conferir contratos originais, tentativas vigentes e gate do Release PR. Não reescrever histórico nem mover tags.

## Prompt operacional para Devin

> Trabalhe somente nos repositórios e ambientes expressamente autorizados pelo owner. Antes de editar, identifique os caminhos e revisões reais da central e de um módulo brownfield, workflows, instalação, baseline, manifest, adapter, matriz, versão mínima, autenticação, proteções e testes de infraestrutura existentes. Compare os contratos com este relatório e registre diferenças. Não envie conteúdo a outros serviços. Se acesso, execução ou processamento não estiverem aprovados, marque a etapa BLOCKED e prossiga apenas nas partes autorizadas.
>
> Prepare mudanças pequenas e separadas em branches de revisão. Primeiro, valide contratos, mocks, negativos e JUnit. Depois, proponha o renderer central em modo de leitura, com Release Please como única fonte da versão, evidência da tentativa autenticada, invalidação e upsert atuais. Reproduza concorrência e os estados sem evidência. Não toque no writer ativo, nos controles ou na publicação sem aprovação específica.
>
> Implemente a seleção opt-in do consumidor de source fixado por SHA somente onde o contrato for compatível. Receba as identidades do fluxo confiável. Preserve o executor padrão, migrações, plano binário analisado e aplicado, state, IDs críticos, runtime e cleanup. Compare o piloto com o executor atual, incluindo falhas, em ambientes separados e autorizados. Sem autorização para infraestrutura, limite-se às fixtures. Não introduza credenciais, serviços de IA, sistemas de evidência ou automações de governança.
>
> Entregue diffs, resultados por caso, links, SHAs, limitações, decisão de adoção e reversão. Liste o que depende de CODEOWNER ou aprovação de segurança. Pare antes de habilitar produção, publicar, criar tags ou fazer merge.
