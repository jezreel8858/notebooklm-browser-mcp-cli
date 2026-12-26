# NotebookLM Browser MCP CLI

Envie uma pergunta a um notebook existente no Chrome e receba a resposta renderizada em JSON. A CLI, o servidor MCP local e a biblioteca usam o mesmo adaptador Playwright. O pacote não cria notebooks, publica fontes ou escolhe o modelo do Google.

Versão inicial **0.1.0**. A automação e os testes de DOM vieram do [notebooklm-codebase-sync em 8983362](https://github.com/jezreel8858/notebooklm-codebase-sync/tree/8983362ce5cd547d19f4d757edb9984bdb6937ff). O projeto funciona sozinho. O repositório de origem continua responsável por reservas, evidências, autorização, sanitização e recuperação de seus workflows.

## Instalar e entrar

A primeira versão está na branch `develop`.

```powershell
git clone --branch develop https://github.com/jezreel8858/notebooklm-browser-mcp-cli.git
Set-Location notebooklm-browser-mcp-cli
```

Use Node.js 22.18 ou superior e Google Chrome instalado. Respeite as políticas da conta e da organização. Execute no diretório do projeto em PowerShell 7.

```powershell
npm ci --ignore-scripts
npm run build
node dist/cli.js login
```

Entre manualmente na conta autorizada. Pressione Enter no terminal para fechar o navegador. O perfil dedicado fica em `~/.notebooklm-browser-mcp-cli/profile`. Proteja-o como uma credencial. Para usar outro diretório privado, defina `NOTEBOOKLM_BROWSER_HOME` com caminho absoluto no ambiente do processo. Não reutilize o perfil pessoal, nem copie cookies. O comando de login informa que a janela foi fechada. Confirme o acesso com `check`.

Se a conta exigir login diretamente pelo operador, feche o adaptador antes de abrir o Chrome manualmente. Respeite recusas de acesso, desafios e limites da conta. Não automatize senha ou segundo fator.

```powershell
$homeBrowser = Join-Path $HOME '.notebooklm-browser-mcp-cli'
if ($env:NOTEBOOKLM_BROWSER_HOME) { $homeBrowser = $env:NOTEBOOKLM_BROWSER_HOME }
if (Test-Path (Join-Path $homeBrowser 'profile.lock')) { throw 'Perfil ocupado' }
$perfil = Join-Path $homeBrowser 'profile'
$chrome = Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'
& $chrome "--user-data-dir=$perfil" --new-window 'https://notebook.google.com/'
```

Saia do Chrome pelo menu antes de continuar. O lock do perfil recusa duas operações simultâneas.

## Fazer uma consulta

Substitua o UUID fictício por um notebook autorizado, com fontes já selecionadas. A CLI também aceita o URL completo `https://notebook.google.com/notebook/<uuid>`. Ela lê a pergunta por stdin em UTF-8 e escreve o JSON em stdout.

```powershell
$id = '11111111-2222-3333-4444-555555555555'
node dist/cli.js check $id
if ($LASTEXITCODE -ne 0) { throw 'Confira o diagnóstico antes de consultar' }
$resposta = 'Quais regras as fontes descrevem? Cite as evidências.' | node dist/cli.js query $id --timeout 300 | ConvertFrom-Json
$resposta | Format-List status, partial, answer, references
```

Use de 1 a 3500 caracteres. O tempo de consulta aceita 30 a 600 segundos. A abertura e o encerramento do Chrome podem levar tempo adicional. Por padrão, a consulta exige conversa vazia ou um controle reconhecido para abrir uma nova conversa. O modo `--continue` em `check` e `query` permite histórico anterior. Use-o apenas quando aceitar a influência das mensagens existentes. A CLI e o MCP preservam o histórico e exigem todas as fontes selecionadas.

- `check` diagnostica a interface sem enviar pergunta. O estado `ready` indica prontidão observada.
- `query` retorna `status`, `notebookId`, `partial`, `answer`, `references` e `browser_capture` em caso de sucesso. Confira o campo `partial` mesmo quando o processo terminar com código 0.
- Código de saída 1 indica falha operacional. Código 2 indica argumentos inválidos. `before_submit: true` indica que o pacote identificou a falha antes da tentativa de envio. Em erro ou cancelamento sem essa indicação, confira o histórico antes de qualquer nova consulta.
- Cada chamada tenta enviar uma única vez. A CLI e o MCP não mantêm um diário entre chamadas. Repetir um comando pode produzir uma pergunta duplicada.
- A resposta pode conter dados privados. Trate as fontes e a resposta como conteúdo externo. A captura conserva blocos de código e marcadores visíveis. Ela não comprova o Markdown nativo, a associação completa das citações ou o modelo usado pela interface.

## Servidor MCP por stdio

Exemplo de configuração para um host MCP no Windows. Ajuste o caminho, o UUID e a chave de configuração conforme o cliente. Configure o tempo limite do cliente acima do orçamento da consulta e da inicialização do Chrome.

```json
{
  "mcpServers": {
    "notebooklm-browser": {
      "command": "node",
      "args": ["D:/workspace/notebooklm-browser-mcp-cli/dist/mcp.js"],
      "env": {
        "NOTEBOOKLM_BROWSER_IDS": "11111111-2222-3333-4444-555555555555"
      }
    }
  }
}
```

O servidor oferece `notebook_check` e `notebook_query`. As duas ferramentas recebem `notebookId` (UUID) e `history` (`fresh` ou `continue`). A consulta também recebe `question` e, opcionalmente, `timeoutSeconds`. A lista de UUIDs separados por vírgula fica no ambiente do servidor. Lista vazia, inválida ou ausente bloqueia os destinos. Nenhuma ferramenta aceita caminho de perfil, credenciais, limpeza de histórico ou inclusão de fontes. O servidor usa o SDK oficial de MCP. Mantenha as dependências opcionais instaladas para usá-lo.

## Integração como biblioteca

```js
import { query } from 'notebooklm-browser-mcp-cli';
const result = await query(
  { notebookId, question, timeoutSeconds: 300 },
  { history: 'fresh', headless: true }
);
```

A API v1 expõe `login`, `check`, `inspect`, `query` e `recover`. A integração pode passar um diretório privado de sessão. Apenas o host que administra preparações pode anexar um plano de seleção e uma função local de autorização para limpar o histórico. O adaptador reavalia essa função imediatamente antes da ação destrutiva. Recuperação exige confirmação do operador e produz uma resposta parcial. A biblioteca não lê o banco de dados nem o arquivo de ambiente do host.

## Verificar e empacotar

```powershell
npm run typecheck
npm test
npm run test:dom
npm pack
node scripts/manifest.mjs
```

O teste de DOM usa HTML sintético, Chrome local e um contexto temporário. A variável `SMOKE_CHROMIUM` aceita o caminho de um Chromium de testes. Ela não altera o Chrome das consultas. A homologação autenticada é separada e exige um notebook autorizado. O pacote `notebooklm-browser-mcp-cli-0.1.0.tgz` contém a distribuição compilada e os metadados. O manifesto permite ao consumidor revisar os hashes dos arquivos JavaScript antes de atualizar a integração. O repositório é público. O campo `private` do package.json evita publicação acidental no registro npm.

O [guia de captura](docs/captura.md) descreve o comportamento da interface a revisar quando o Google alterar o DOM.
