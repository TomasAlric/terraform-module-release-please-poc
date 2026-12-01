# Containers Products · Terraform Release Automation

Automação de releases acumulativas para um módulo Terraform por repositório. O Release Please 17.6.0 calcula a versão, atualiza o changelog e prepara um único Release PR por módulo e branch. A certificação testa a árvore combinada. O comitê decide o merge do Release PR e a publicação segue a proposta autorizada.

## Começar

Para o diagnóstico e os testes locais, use Git, Node.js com npm, Python 3, Bash, jq e a CLI `gh` autenticada no host do módulo. Instale a versão de Terraform revisada para o módulo.

Use o SHA de adoção do kit. Esse SHA identifica os arquivos da automação. O manifest do módulo identifica sua própria versão publicada e o lockfile fixa a versão da biblioteca.

```bash
git clone "$KIT_REPOSITORY_URL" terraform-release-automation
git -C terraform-release-automation checkout --detach "$KIT_SHA"
KIT="$(cd terraform-release-automation && pwd)"
(cd "$KIT/kit/release" && npm ci --ignore-scripts --no-audit --no-fund)

python3 "$KIT/kit/export.py" central --preview --output "$PWD/shared-export"
python3 "$KIT/kit/export.py" central --output "$PWD/shared-export"
python3 "$KIT/kit/export.py" module --preview --output "$PWD/module-export" --against "$MODULE_CLONE"
python3 "$KIT/kit/export.py" module --output "$PWD/module-export"
```

O exportador usa uma lista explícita e escreve em diretório novo. Se a comparação encontrar um caller ou configuração existente, use o segundo export para preparar um diff separado e integre cada conflito no PR do módulo. Publique os arquivos centrais em `example-org/reusable-workflows-containers-products` e configure os callers do módulo com o SHA do commit nessa central.

No clone do módulo, faça o [inventário brownfield](docs/brownfield-adoption.md) antes de preparar o manifest. Consulte o [inventário de arquivos](docs/adoption/install.md) e a [configuração dos callers e credenciais](docs/security-hardening.md).

## Operação

- [Arquitetura e responsabilidades](docs/architecture.md)
- [RUN & BUILD e rotina do comitê](docs/release-management.md)
- [Preview, concorrência e candidatas](docs/release-version-preview.md)
- [Adaptadores EKS e ECS](docs/corporate-integration-guide.md)
- [Auditoria, recuperação e desativação](docs/release-candidate-management.md)
- [Validação e evidências](docs/validation-report.md)
- [Prompt operacional para o Devin](docs/adoption/devin-release-please-prompt.md)

## Validação local

```bash
bash validation/check.sh
terraform init -backend=false -input=false
terraform test -no-color
```

A raiz contém o módulo de referência, seus testes Terraform e seu histórico de releases. Os testes de instalação e upgrade usam `terraform_data` e referências Git remotas. EKS e ECS precisam dos executores e das evidências dos módulos de destino.
