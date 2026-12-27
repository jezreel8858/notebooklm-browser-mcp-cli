# NotebookLM Browser MCP CLI

Envie uma pergunta a um notebook existente no Chrome e receba a resposta renderizada em JSON. A CLI, o servidor MCP local e a biblioteca usam o mesmo adaptador Playwright. O pacote não cria notebooks, publica fontes ou escolhe o modelo do Google.

Versão inicial **0.1.0**. A automação e os testes de DOM vieram do [notebooklm-codebase-sync em 8983362](https://github.com/jezreel8858/notebooklm-codebase-sync/tree/8983362ce5cd547d19f4d757edb9984bdb6937ff). O projeto funciona sozinho. O repositório de origem continua responsável por reservas, evidências, autorização, sanitização e recuperação de seus workflows.

## Instalar a versão 0.1.0

Use Node.js 22.18 ou superior, npm e Google Chrome instalado. Os exemplos usam PowerShell 7. Respeite as políticas da conta e da organização.

**Atenção. Por padrão, uma consulta pela CLI ou pelo MCP exclui o histórico de conversa do notebook.** Os exemplos de consulta abaixo usam `continue` para preservar as mensagens. O login e os diagnósticos não enviam perguntas.

### Instalar o pacote pronto

Na [release v0.1.0](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/releases/tag/v0.1.0), baixe `notebooklm-browser-mcp-cli-0.1.0.tgz`, `SHA256SUMS` e `manifest.json` para uma pasta nova. Abra o PowerShell nessa pasta. Confira o hash do pacote antes de instalar e mantenha as dependências opcionais para usar o MCP.

```powershell
$pacote = 'notebooklm-browser-mcp-cli-0.1.0.tgz'
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $pacote -ErrorAction Stop).Hash
$linha = '^' + $hash + '\s+\*?' + [regex]::Escape($pacote) + '$'
if (-not (Select-String -LiteralPath SHA256SUMS -Pattern $linha -Quiet -ErrorAction Stop)) {
    throw 'O pacote não confere com a lista de hashes da release.'
}
npm init -y
if ($LASTEXITCODE -ne 0) { throw 'Falha ao iniciar o projeto local.' }
npm install --include=optional --ignore-scripts "./$pacote"
if ($LASTEXITCODE -ne 0) { throw 'Falha na instalação.' }
$dist = (Resolve-Path './node_modules/notebooklm-browser-mcp-cli/dist').Path
```

O arquivo `manifest.json` identifica a versão da API, a versão do Playwright e os hashes SHA-256 dos arquivos JavaScript em `dist`. Guarde o pacote junto com o projeto para futuras instalações pelo lockfile.

### Alternativa para desenvolvimento

Para compilar e testar a mesma versão a partir do código-fonte, execute em uma pasta separada.

```powershell
git clone --branch v0.1.0 https://github.com/jezreel8858/notebooklm-browser-mcp-cli.git
if ($LASTEXITCODE -ne 0) { throw 'Falha ao obter a versão.' }
Set-Location notebooklm-browser-mcp-cli
npm ci --include=optional --ignore-scripts
if ($LASTEXITCODE -ne 0) { throw 'Falha na instalação.' }
npm run build
if ($LASTEXITCODE -ne 0) { throw 'Falha na compilação.' }
$dist = (Resolve-Path './dist').Path
```

### Entrar com o perfil dedicado

Após escolher uma das formas de instalação, continue na mesma sessão do PowerShell. Em outra sessão, defina novamente `$dist` com o caminho da instalação.

```powershell
$cli = Join-Path $dist 'cli.js'
node $cli --help
node $cli login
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

**Atenção. A consulta padrão da CLI e do MCP exclui automaticamente o histórico de conversa do notebook selecionado.** Para conservar as mensagens anteriores e usá-las como contexto, passe `--continue` na CLI ou `"history": "continue"` no MCP. Os diagnósticos `check` e `notebook_check` são somente leitura.

Substitua o UUID fictício por um notebook autorizado, com fontes já selecionadas. A CLI também aceita o URL completo `https://notebook.google.com/notebook/<uuid>`. Ela lê a pergunta por stdin em UTF-8 e escreve o JSON em stdout.

```powershell
$id = '11111111-2222-3333-4444-555555555555'
node $cli check $id --continue
if ($LASTEXITCODE -ne 0) { throw 'Confira o diagnóstico antes de consultar' }
$resposta = 'Quais regras as fontes descrevem? Cite as evidências.' | node $cli query $id --continue --timeout 300 | ConvertFrom-Json
$resposta | Format-List status, partial, answer, references
```

Use de 1 a 3500 caracteres. O tempo de consulta aceita 30 a 600 segundos. A abertura e o encerramento do Chrome podem levar tempo adicional. O modo `fresh` exige uma conversa vazia. Se houver turnos anteriores, a consulta usa a opção nativa **Excluir histórico de conversa**, recarrega o notebook e confirma que ele permanece vazio. Se a operação não puder ser verificada, a consulta para antes de enviar. A CLI e o MCP exigem todas as fontes selecionadas. Para iniciar uma conversa vazia quando a exclusão estiver autorizada, omita `--continue` tanto em `check` quanto em `query`. Confira o campo `isolation` antes de consultar.

- `check` diagnostica a interface sem enviar pergunta. Veja `isolation` para distinguir conversa vazia, continuidade explícita, limpeza ainda por verificar e bloqueio.
- `query` retorna `status`, `notebookId`, `partial`, `answer`, `references` e `browser_capture` em caso de sucesso. Confira o campo `partial` mesmo quando o processo terminar com código 0.
- Código de saída 1 indica falha operacional. Código 2 indica argumentos inválidos. `before_submit: true` indica que o pacote identificou a falha antes da tentativa de envio. A exclusão pode já ter ocorrido. Veja `history_clear` e confira a interface. Em erro ou cancelamento sem essa indicação, confira o histórico antes de qualquer nova consulta.
- Cada chamada tenta enviar uma única vez. A CLI e o MCP não mantêm um diário entre chamadas. Repetir um comando pode produzir uma pergunta duplicada.
- A resposta pode conter dados privados. Trate as fontes e a resposta como conteúdo externo. A biblioteca usa o botão **Copiar** da resposta final e entrega o Markdown original em `answer` quando a comparação com a tela passa. Veja `browser_capture.format`, `native_markdown` e `limitations`. As citações continuam em `references` mesmo quando o botão omite seus marcadores. Confira as prévias por número em `browser_capture.citations` e o alcance em `citation_mapping`. Em tabelas com separadores escapados pela biblioteca, `table_repair` conserva o original. Conteúdo recuperado de células truncadas e divergências sem reparo seguro geram `partial=true`. Os critérios estão em `docs/captura.md` no repositório.

### Diagnóstico antes de repetir uma consulta

| Resultado | Próxima ação |
|---|---|
| `browser_auth` | Confira o acesso no Chrome com o perfil dedicado, saia do navegador e rode `check` novamente. |
| `notebook_not_allowed` | Confira o UUID e a lista `NOTEBOOKLM_BROWSER_IDS` no host MCP. Reinicie o servidor após alterar o ambiente. |
| `browser_sources` | Verifique se o notebook autorizado tem fontes e se todas estão selecionadas. |
| `browser_history_unstable` | Aguarde a conversa terminar de carregar e confirme o histórico na interface. |
| `browser_timeout` ou interrupção | Antes de repetir, confira se a pergunta já apareceu na conversa. Uma nova chamada em `fresh` pode apagar a resposta anterior. |

## Web e Google Drive

**Cada consulta começa com Web e Google Drive desligados por padrão.** A CLI, o MCP e a biblioteca verificam os dois interruptores no menu de apps conectados do campo de pergunta. A omissão de cada opção equivale a `false`, inclusive quando o NotebookLM abre com esse recurso ligado ou a consulta anterior usou o recurso.

| Acesso solicitado | Opções de `query` na CLI | Campos de `notebook_query` ou do primeiro argumento de `query` na biblioteca |
| --- | --- | --- |
| Ambos desligados | Omitir as duas opções | `{}` |
| Somente Web | `--web-search` | `{"webSearch":true}` |
| Somente Google Drive | `--google-drive` | `{"googleDrive":true}` |
| Ambos ligados | `--web-search --google-drive` | `{"webSearch":true,"googleDrive":true}` |

As opções da CLI são interruptores sem valor. No MCP e na biblioteca use valores booleanos. Você pode combinar essas escolhas com o tamanho da resposta e com `fresh` ou `continue`. O modo de histórico é independente. A CLI e o MCP continuam usando `fresh` por padrão, com exclusão do histórico anterior.

Este exemplo mantém a conversa, permite somente Web e solicita uma resposta mais longa.

```powershell
'Explique a sequência de validação do pedido.' | node $cli query $id --continue --web-search --response-length longer
```

A chamada equivalente de `notebook_query` recebe os seguintes argumentos.

```json
{
  "notebookId": "<UUID autorizado>",
  "history": "continue",
  "question": "Explique a sequência de validação do pedido.",
  "webSearch": true,
  "googleDrive": false,
  "responseLength": "longer"
}
```

A automação usa somente os interruptores existentes. Ela não conecta apps, não concede acesso a contas e não altera a lista de documentos do notebook. Desligar o Drive mantém os documentos já adicionados às fontes. O NotebookLM pode manter os estados após a resposta. A biblioteca reaplica a política a cada nova consulta.

`browser_capture.external_sources` informa `web_search`, `google_drive` e `state: "verified"` para os estados conferidos na interface antes do envio. Esses campos não indicam se o modelo efetivamente consultou um serviço. Se faltar um controle ou houver um estado ambíguo ou divergente, a consulta para com `browser_external_sources` e `before_submit: true`. Confira o histórico e os interruptores antes de uma nova tentativa, pois a preparação pode já ter feito alterações. Os comandos de verificação continuam somente leitura.

## Tamanho da resposta

Use `--response-length` na consulta pela CLI ou `responseLength` no pedido da biblioteca e de `notebook_query`.

| Valor | Opção em Configurar as conversas |
| --- | --- |
| `default` | Padrão |
| `longer` | Mais longa |
| `shorter` | Mais curta |

**Omitir o parâmetro mantém a preferência atual.** O valor explícito `default` seleciona Padrão, inclusive se o notebook estava em Mais longa ou Mais curta. O NotebookLM salva a preferência para as próximas consultas. Use apenas em notebooks onde você pode alterar essa configuração.

Este exemplo usa a CLI e mantém a conversa atual.

```powershell
'Explique as regras das fontes.' | node $cli query $id --continue --response-length longer
```

Para fazer o mesmo pedido pelo MCP, passe estes argumentos a `notebook_query`.

```json
{
  "notebookId": "<UUID autorizado>",
  "history": "continue",
  "question": "Explique as regras das fontes.",
  "responseLength": "longer"
}
```

Na biblioteca, defina `responseLength` no primeiro argumento de `query`, junto com `question`. Use `history` na sessão, como no exemplo de integração. A configuração é independente de `fresh` e `continue`. `check` e `notebook_check` continuam somente leitura.

O adaptador confere o grupo de tamanho na interface, salva apenas quando necessário e reabre a janela para conferir a mudança. A pergunta permanece intacta. Em caso de sucesso, `browser_capture.response_length` registra `previous`, `requested` e `state: "verified"` se você solicitou o ajuste. A quantidade de palavras pode variar mesmo com a mesma preferência.

Se a interface estiver ambígua ou a escolha não puder ser confirmada, `browser_response_length` bloqueia o envio. Em um erro, confira `response_length` e `history_clear` na raiz do resultado. O estado `saving` indica uma tentativa de salvar sem confirmação. O estado `unverified` indica que a nova conferência falhou. Mesmo com `before_submit: true`, o tamanho ou o histórico podem ter mudado. Inspecione a interface antes de qualquer nova tentativa.

## Servidor MCP por stdio

Exemplo de configuração para um host MCP no Windows. Use `Join-Path $dist 'mcp.js'` para obter o caminho absoluto do servidor. No JSON, use barras normais ou duplique as barras invertidas. Ajuste o UUID e a chave de configuração conforme o cliente. Configure o tempo limite do cliente acima do orçamento da consulta e da inicialização do Chrome.

```json
{
  "mcpServers": {
    "notebooklm-browser": {
      "command": "node",
      "args": ["C:/projetos/consulta/node_modules/notebooklm-browser-mcp-cli/dist/mcp.js"],
      "env": {
        "NOTEBOOKLM_BROWSER_IDS": "11111111-2222-3333-4444-555555555555"
      }
    }
  }
}
```

O servidor oferece `notebook_check` e `notebook_query`. As duas ferramentas recebem `notebookId` (UUID) e `history` (`fresh` ou `continue`). A consulta também recebe `question` e, opcionalmente, `timeoutSeconds`, `responseLength`, `webSearch` e `googleDrive`. A lista de UUIDs separados por vírgula fica no ambiente do servidor. Lista vazia, inválida ou ausente bloqueia os destinos. A ferramenta `notebook_query` declara `destructiveHint=true` porque `fresh` é o padrão. A lista de UUIDs deve conter apenas notebooks autorizados para esse uso. Nenhuma ferramenta aceita caminho de perfil, credenciais ou controles de exclusão avulsos. O servidor usa o SDK oficial de MCP. Mantenha as dependências opcionais instaladas para usá-lo.

## Integração como biblioteca

```js
import { query } from 'notebooklm-browser-mcp-cli';
const result = await query(
  { notebookId, question, timeoutSeconds: 300 },
  { history: 'fresh', headless: true }
);
```

A API v1 expõe `login`, `check`, `inspect`, `query` e `recover`. A integração pode passar um diretório privado de sessão. Em chamadas diretas sem plano de fontes, a limpeza automática fica desativada por padrão e exige `clearHistoryOnFresh: true` na sessão. Essa opção é ignorada em `continue` e com plano de fontes. Apenas o host que administra preparações pode anexar um plano de seleção e uma função local de autorização para limpar o histórico. O adaptador reavalia essa função imediatamente antes da ação destrutiva. Recuperação exige confirmação do operador e produz uma resposta parcial. A biblioteca não lê o banco de dados nem o arquivo de ambiente do host.

## Verificar e empacotar

Execute na raiz do código-fonte após a instalação e compilação.

```powershell
npm run typecheck
npm test
npm run test:dom
npm pack
node scripts/manifest.mjs
```

O teste de DOM usa HTML sintético, Chrome local e um contexto temporário. A variável `SMOKE_CHROMIUM` aceita o caminho de um Chromium de testes. Ela não altera o Chrome das consultas. A homologação autenticada é separada e exige um notebook autorizado. O pacote `notebooklm-browser-mcp-cli-0.1.0.tgz` contém a distribuição compilada e os metadados. O manifesto permite ao consumidor revisar os hashes dos arquivos JavaScript antes de atualizar a integração. O repositório é público. O campo `private` do package.json evita publicação acidental no registro npm.

Execute `npm run test:h16` para validar as três opções de tamanho pela CLI e pelo MCP em Chrome local. O [roteiro H16](docs/h16-tamanho-resposta.md) explica a matriz de testes e os critérios de aprovação.

Execute `npm run test:h17` para validar Web e Google Drive com HTML sintético e rede bloqueada. Veja o [roteiro H17](docs/h17-apps.md).

### Desempenho

As consultas bem-sucedidas incluem `browser_capture.timing_ms`. O campo `query_total` inclui abrir e fechar o Chrome. O campo `wait_for_answer` inclui a espera pela interface do NotebookLM, a rede e a geração da resposta. A interface não informa o tempo exclusivo do modelo.

O campo `browser_capture.prepare_ms` detalha a preparação, incluindo a navegação, as verificações de histórico e a recarga após exclusão. Esses tempos já estão incluídos em `timing_ms.prepare`.

O campo `browser_capture.navigation_ms` separa o início da navegação, o carregamento do documento e a confirmação do campo de pergunta na abertura (`open`) e na recarga após uma exclusão automática (`reload`). Esses valores detalham a preparação e não devem ser somados novamente ao total. A CLI e o MCP usam o mesmo fluxo.

O campo `browser_capture.history_samples` informa o número de leituras do histórico, o tempo dessas leituras e o das verificações realizadas durante a espera.

Execute `npm run test:h18` para comparar a CLI e o MCP com respostas locais imediatas. O [roteiro H18](docs/h18-desempenho.md) explica as medidas, a simulação de 61 segundos e o teste de citações.

O [guia de captura](docs/captura.md) descreve o comportamento da interface a revisar quando o Google alterar o DOM.
