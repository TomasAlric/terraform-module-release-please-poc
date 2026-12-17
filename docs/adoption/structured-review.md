# Revisão estruturada de módulos Terraform

Esta extensão da central acrescenta duas leituras informativas e exporta o comentário compacto antes avaliado no [experimento de evolução](https://github.com/TomasAlric/terraform-module-release-please-poc/tree/8a804bd3ac83b182ffa04fc38e35b5cb58dfbc39). Os leitores recebem dados produzidos por processos distintos. A certificação mantém o envelope e as verificações da política v4.

| Etapa | Use na central | Configure no módulo |
|---|---|---|
| Contratos e mocks | O job de contratos e a verificação da tentativa alimentam o gate | Casos, JUnit e expectativas do pacote, inclusive compatibilidade com consumidores existentes |
| Declarações do módulo | `kit/review/contract-delta.py` compara dois commits Git | Pacote alvo e casos que exigem decisão de compatibilidade |
| Impacto de plano | `kit/review/plan-summary.py` descreve as operações observadas | O executor gera e aplica o plano salvo. A política do módulo estabelece recursos críticos e operações autorizadas |
| Greenfield e Brownfield | `kit/adapters/run.sh` valida a interface. `kit/certification/aggregate-gate.py` verifica os relatórios | Consumidor, backend, identidade de execução, controle de concorrência, contratos, API de runtime e recuperação |
| Comentário | `kit/release/compact-comment.cjs` oferece apresentação opcional | O writer usa o verificador existente e mantém marcador, autoria e atualização única |
| Previsão e acumulação | O kit fixado usa Release Please para prever versão e produzir a proposta a partir da main | Seleção e revisão do lote antes de integrar mudanças |
| Certificação e publicação | O gate associa a tentativa, proposta e árvore efetivamente testada. A publicação conferida usa tag, certificado e recuperação existentes | Aprovação da árvore acumulada e aprovação da publicação após o comitê |

## Contrato público

Execute a partir do clone do módulo com os dois commits já disponíveis. A revisão aceita arquivos `.tf` do diretório indicado e compara variáveis, defaults, validações, tipos e outputs. Ela registra o campo que mudou e se uma variável adicionada ou alterada passa a ser obrigatória ou opcional. O resultado omite os valores, o texto das expressões e os corpos dos blocos. A compatibilidade real ainda depende dos consumidores e contratos testados.

```bash
python3 -m venv /tmp/terraform-review-env
/tmp/terraform-review-env/bin/python -m pip install   -r "$KIT/kit/review/requirements.txt"
/tmp/terraform-review-env/bin/python "$KIT/kit/review/contract-delta.py"   "$STABLE_SHA" "$CANDIDATE_SHA" --package-path .
```

O JSON de saída tem `schema`, `status` e `changes`. Cada mudança traz `kind`, `name` e `fields`. Use `status: review` para sinalizar análise manual. O leitor devolve essa condição para arquivos de override, JSON HCL, links, campos desconhecidos e entradas acima dos limites. Ele lê Git sem checkout, execução do Terraform ou acesso ao ambiente. Code reviews podem usar esse leitor sem receber credenciais da publicação.

## Plano observado

Em um executor de teste autorizado, escolha o consumidor e gere o plano original. Converta para JSON no mesmo ambiente e passe pelo leitor de revisão. Trate o plano binário e o JSON bruto como dados internos do executor.

```bash
terraform plan -input=false -out=upgrade.tfplan
terraform show -json upgrade.tfplan |
  python3 "$KIT/kit/review/plan-summary.py"
```

O sumário descreve `no_op`, `output_only` ou `resource_changes` com contagens separadas. Para updates, informa tipos e nomes dos atributos de primeiro nível afetados. Chaves de instâncias, endereços brutos e valores são omitidos. Ações destrutivas e valores desconhecidos pedem revisão. Formato incompatível, plano incompleto, drift, operação indeterminada ou identidade ambígua produzem `kind: unknown` com contagens nulas. A análise usa o formato de plano do Terraform 1.17 e pede revisão quando faltam seus campos obrigatórios. A versão mínima dos módulos e os contratos Terraform anteriores continuam definidos pelo pacote. [Formato JSON oficial](https://developer.hashicorp.com/terraform/internals/json-format).

Os dois utilitários entregam dados para a revisão humana e retornam um documento JSON inclusive quando o estado é `review`. Seus códigos de saída servem ao consumo dos dados. Decisões do gate continuam usando `kit/certification/analyze-plan.py`, relatórios dos adaptadores e a verificação do candidato. O executor mantém o hash do binário analisado e aplica o mesmo arquivo quando cabível.

## Consumidor e ciclo de release

Mantenha o Greenfield com state isolado e limpo para instalar a candidata. No Brownfield, preserve o HCL e os inputs do consumidor anterior, o diretório, backend, state, lockfile e opções do provider quando o objetivo for comparar versões. Reutilize a [experiência de source dinâmico](https://github.com/TomasAlric/terraform-module-release-please-poc/blob/8a804bd3ac83b182ffa04fc38e35b5cb58dfbc39/experiments/dynamic-source/GUIDE.md) para consumidores Terraform 1.17. Verifique revisão e árvore depois do init. Caso uma migração legítima exija alterar os inputs, modele o fluxo do consumidor no adaptador. Conserve o executor legado compatível quando preciso.

Este export preserva a opção de manter os jobs da instalação como estão. Para habilitar o comentário compacto, o writer protegido pode chamar `renderForRun(ctx, pr, request, run)` depois das verificações de proposta da instalação. O renderer usa a verificação central, reavalia a tentativa atual e então apresenta a certificação. Compare os exemplos simulados [antes](../compact-before.md) e [depois](../compact-after.md). `render(ctx, request, state)` serve a estados informativos, pendência e invalidação.

Planeje adotar em preview antes de ativar execução e publicação. Certifique a árvore acumulada efetiva após integrar as features selecionadas. Compare a compatibilidade da árvore combinada com a última estável e confirme cleanup em caso de falha ou cancelamento. Separe o backend e a identidade de execução da credencial de publicação. Reuse os mecanismos operacionais do ambiente.

## Reproduzir sem infraestrutura remota

```bash
python3 kit/export.py central --preview --output /tmp/terraform-kit-review
python3 -B kit/review/tests/test_review.py -v
npm ci --prefix kit/release --ignore-scripts --no-audit --no-fund
node kit/release/tests/compact-comment.cjs
```

Os testes de revisão precisam das dependências fixadas e do Terraform 1.17.3 para a fixture de planos salvos. Criam objetos apenas em Git temporário e um recurso nativo `terraform_data` em state local. O renderer usa relatórios do agregador e respostas de API simuladas. A execução em um módulo adicional, o encaixe com os controles do ambiente e a homologação do runtime exigem um piloto.
