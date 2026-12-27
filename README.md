# NotebookLM Browser MCP CLI

Consulte um notebook existente no Google Chrome e receba a resposta em Markdown, com referências e diagnósticos em JSON. A CLI, o servidor MCP local e a biblioteca Node.js usam o mesmo adaptador Playwright. Esta integração independente e não oficial não tem vínculo com o Google.

> **Risco de perda de dados. Por padrão, a CLI e o MCP excluem o histórico de conversa do notebook antes de enviar uma pergunta.** Para preservar as mensagens e usá-las como contexto, passe `--continue` na CLI ou `"history": "continue"` no MCP. O login e os diagnósticos não enviam perguntas.

O pacote não cria notebooks, publica fontes ou escolhe o modelo. Mudanças na interface do Google podem interromper a automação ou limitar a captura. Confira as fontes antes de usar uma resposta.

## Pré-requisitos

- Node.js **22.18.0 ou superior** e npm.
- Google Chrome instalado separadamente para autenticar e consultar. A instalação do pacote não baixa o navegador.
- Conta autorizada, notebook existente com fontes e permissão para usar automação. Use um perfil de navegador dedicado.
- Para o MCP, mantenha as dependências opcionais `@modelcontextprotocol/sdk` e `zod`. A CLI e a biblioteca funcionam sem elas.

## Instalação

Os comandos do registro se aplicam após a publicação de **0.1.1** no npm. Até lá, use o [pacote da GitHub Release](#instalação-pela-github-release). Antes de executar um pacote baixado, confira o nome, a versão e a origem.

### CLI global

```sh
npm install -g notebooklm-browser-mcp-cli
nlm-browser --version
nlm-browser --help
```

### Instalação local

Para usar a biblioteca e os executáveis em um projeto Node.js, rode na raiz do projeto consumidor.

```sh
npm install notebooklm-browser-mcp-cli
npm exec --offline -- nlm-browser -v
```

Em ambiente corporativo, fixe a versão aprovada com `npm install --save-exact --include=optional --ignore-scripts notebooklm-browser-mcp-cli@0.1.1`. Guarde o lockfile no projeto e use `npm ci --include=optional --ignore-scripts` para reproduzir a instalação. Nos exemplos abaixo, substitua `nlm-browser` por `npm exec --offline -- nlm-browser` para chamar a instalação local.

### Execução sob demanda

O pacote oferece dois executáveis. O `npx` precisa do nome do pacote **e** do comando desejado. O primeiro exemplo exibe a ajuda. O segundo inicia um servidor que aguarda um cliente por stdio.

```sh
npx --yes --package=notebooklm-browser-mcp-cli@0.1.1 nlm-browser --help
npx --yes --package=notebooklm-browser-mcp-cli@0.1.1 nlm-browser-mcp
```

## Início rápido e autenticação

Execute o login em um terminal interativo. Entre manualmente na conta autorizada e pressione Enter no terminal para fechar o Chrome.

```sh
nlm-browser login
```

A saída `authentication: "not_verified"` indica que o login precisa ser confirmado com `check`. Substitua o UUID fictício pelo identificador de um notebook autorizado. A CLI também aceita o URL completo `https://notebook.google.com/notebook/<uuid>`.

**PowerShell 7**

```powershell
$id = '11111111-2222-3333-4444-555555555555'
nlm-browser check $id --continue
if ($LASTEXITCODE -ne 0) { throw 'Confira o diagnóstico antes de consultar.' }
```

**Bash**

```bash
id='11111111-2222-3333-4444-555555555555'
nlm-browser check "$id" --continue
```

O perfil padrão fica em `~/.notebooklm-browser-mcp-cli/profile`. Para mudar a pasta base, defina `NOTEBOOKLM_BROWSER_HOME` com um caminho absoluto privado **antes** do login. Use o mesmo valor na CLI, no processo MCP e na biblioteca. Um bloqueio impede operações simultâneas no mesmo perfil.

Se a conta exigir entrada direta pelo operador, pare o adaptador e abra manualmente o Chrome com o perfil dedicado. Exemplo para uma instalação padrão no Windows.

```powershell
$homeBrowser = Join-Path $HOME '.notebooklm-browser-mcp-cli'
if ($env:NOTEBOOKLM_BROWSER_HOME) { $homeBrowser = $env:NOTEBOOKLM_BROWSER_HOME }
if (Test-Path (Join-Path $homeBrowser 'profile.lock')) { throw 'Perfil ocupado' }
$perfil = Join-Path $homeBrowser 'profile'
$chrome = Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'
& $chrome "--user-data-dir=$perfil" --new-window 'https://notebook.google.com/'
```

Saia do Chrome pelo menu antes de continuar. Respeite recusas de acesso, desafios e limites da conta. Nunca automatize a senha ou o segundo fator.

## CLI

`nlm-browser --version` e `nlm-browser -v` exibem a versão instalada sem abrir o navegador. Use `nlm-browser --help` para consultar a sintaxe.

### Histórico e envio

| Modo | CLI | MCP | Efeito ao consultar |
| --- | --- | --- | --- |
| `continue` | `--continue` | `"history": "continue"` | Preserva as mensagens e usa a conversa como contexto. |
| `fresh` | Omitir `--continue` | Omitir `history` ou usar `"fresh"` | Exige uma conversa vazia. **Exclui o histórico existente** pela interface, recarrega e confirma a limpeza antes do envio. |

Use o mesmo modo no diagnóstico e na consulta. `check` e `notebook_check` são somente leitura. Confira `isolation` para distinguir conversa vazia, continuidade explícita, limpeza ainda por verificar e bloqueio. A CLI e o MCP exigem todas as fontes selecionadas. Em `fresh`, só prossiga se tiver autorização para apagar as mensagens.

Envie a pergunta por stdin em UTF-8, com 1 a 3500 caracteres e até 16 KiB de entrada. O tempo limite de consulta aceita de 30 a 600 segundos e o padrão é 300. Reserve tempo extra para iniciar e fechar o Chrome. Escolha **um** dos exemplos a seguir após o diagnóstico, na mesma sessão de terminal.

**PowerShell 7**

```powershell
$resposta = 'Quais regras as fontes descrevem? Cite as evidências.' |
    nlm-browser query $id --continue --timeout 300 |
    ConvertFrom-Json
if ($LASTEXITCODE -ne 0) {
    $resposta | Format-List category, before_submit, history_clear, response_length
    throw 'Inspecione a conversa antes de repetir a consulta.'
}
$resposta | Format-List status, partial, answer, references
```

**Bash**

```bash
printf '%s\n' 'Quais regras as fontes descrevem? Cite as evidências.' |
  nlm-browser query "$id" --continue --timeout 300
```

Para perguntas privadas, evite literais no histórico do terminal. Leia um arquivo UTF-8 protegido com `Get-Content -Raw -Encoding utf8 -LiteralPath ./pergunta.txt | nlm-browser query $id --continue` no PowerShell ou `nlm-browser query "$id" --continue < pergunta.txt` no Bash.

### Como interpretar o resultado

- **Código 0** indica sucesso do comando. Em `query`, confira `status`, `notebookId`, `answer`, `references` e `browser_capture`. Se `partial` for verdadeiro, revise a resposta na tela. Pode haver trechos truncados, conteúdo recuperado ou divergências de captura.
- **Código 1** indica falha operacional. **Código 2** indica argumentos inválidos. Leia `category` no JSON de stdout. A ajuda de uso em caso de erro vai para stderr.
- `before_submit: true` indica falha antes da tentativa de envio. Mesmo assim, o histórico ou as configurações podem ter mudado. Confira `history_clear`, `response_length` e a interface. Em erro ou cancelamento sem essa indicação, verifique se a pergunta já apareceu no notebook.
- Cada chamada tenta enviar uma vez. A CLI e o MCP não mantêm diário entre chamadas. Repetir um comando pode duplicar a pergunta ou apagar a resposta anterior.

A biblioteca usa o botão **Copiar** da resposta final e entrega o Markdown original em `answer` quando a comparação com a tela passa. Confira `browser_capture.format`, `native_markdown` e `limitations`. As citações continuam em `references` mesmo quando a cópia omite os marcadores. Veja as prévias por número em `browser_capture.citations` e o alcance em `citation_mapping`. Para tabelas com separadores escapados pela biblioteca, `table_repair` conserva o original. Consulte os [critérios de captura](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/blob/main/docs/captura.md).

### Web e Google Drive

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
'Explique a sequência de validação do pedido.' | nlm-browser query $id --continue --web-search --response-length longer
```

Se houver autorização para consultar apenas o Drive entre os apps conectados, use `'Quais prazos estão documentados?' | nlm-browser query $id --continue --google-drive`.

A chamada de `notebook_query` equivalente ao primeiro exemplo, com acesso à Web, recebe os seguintes argumentos.

```json
{
  "notebookId": "11111111-2222-3333-4444-555555555555",
  "history": "continue",
  "question": "Explique a sequência de validação do pedido.",
  "webSearch": true,
  "googleDrive": false,
  "responseLength": "longer"
}
```

A automação usa somente os interruptores existentes. Ela não conecta apps, não concede acesso a contas e não altera a lista de documentos do notebook. Desligar o Drive mantém os documentos já adicionados às fontes. O NotebookLM pode manter os estados após a resposta. A biblioteca reaplica a política a cada nova consulta.

`browser_capture.external_sources` informa `web_search`, `google_drive` e `state: "verified"` para os estados conferidos na interface antes do envio. Esses campos não indicam se o modelo efetivamente consultou um serviço. Se faltar um controle ou houver um estado ambíguo ou divergente, a consulta para com `browser_external_sources` e `before_submit: true`. Confira o histórico e os interruptores antes de uma nova tentativa, pois a preparação pode já ter feito alterações. Os comandos de verificação continuam somente leitura.

### Tamanho da resposta

Use `--response-length` na consulta pela CLI ou `responseLength` no pedido da biblioteca e de `notebook_query`.

| Valor | Opção em Configurar as conversas |
| --- | --- |
| `default` | Padrão |
| `longer` | Mais longa |
| `shorter` | Mais curta |

**Omitir o parâmetro mantém a preferência atual.** O valor explícito `default` seleciona Padrão, inclusive se o notebook estava em Mais longa ou Mais curta. O NotebookLM salva a preferência para as próximas consultas. Use apenas em notebooks onde você pode alterar essa configuração.

Este exemplo usa a CLI e mantém a conversa atual.

```powershell
'Explique as regras das fontes.' | nlm-browser query $id --continue --response-length longer
```

Para fazer o mesmo pedido pelo MCP, passe estes argumentos a `notebook_query`.

```json
{
  "notebookId": "11111111-2222-3333-4444-555555555555",
  "history": "continue",
  "question": "Explique as regras das fontes.",
  "responseLength": "longer"
}
```

Na biblioteca, defina `responseLength` no primeiro argumento de `query`, junto com `question`. Use `history` na sessão, como no exemplo de integração. A configuração é independente de `fresh` e `continue`. `check` e `notebook_check` continuam somente leitura.

O adaptador confere o grupo de tamanho na interface, salva apenas quando necessário e reabre a janela para conferir a mudança. A pergunta permanece intacta. Em caso de sucesso, `browser_capture.response_length` registra `previous`, `requested` e `state: "verified"` se você solicitou o ajuste. A quantidade de palavras pode variar mesmo com a mesma preferência.

Se a interface estiver ambígua ou a escolha não puder ser confirmada, `browser_response_length` bloqueia o envio. Em um erro, confira `response_length` e `history_clear` na raiz do resultado. O estado `saving` indica uma tentativa de salvar sem confirmação. O estado `unverified` indica que a nova conferência falhou. Mesmo com `before_submit: true`, o tamanho ou o histórico podem ter mudado. Inspecione a interface antes de qualquer nova tentativa.

## Servidor MCP por stdio

Faça o login pela CLI antes de iniciar o servidor. O servidor só aceita UUIDs presentes em `NOTEBOOKLM_BROWSER_IDS`, separados por vírgula. Uma lista ausente, vazia ou inválida bloqueia todos os destinos. Restrinja a lista aos notebooks autorizados e reinicie o servidor ao alterá-la. O bloqueio da lista é exclusivo do MCP.

| Ferramenta | Entradas e efeitos |
| --- | --- |
| `notebook_check` | Recebe `notebookId` e o modo opcional `history`. Diagnóstico somente leitura (`readOnlyHint=true`). |
| `notebook_query` | Recebe os mesmos campos e `question`. Aceita `timeoutSeconds`, `responseLength`, `webSearch` e `googleDrive`. Declara `destructiveHint=true` e `idempotentHint=false`. **O padrão `fresh` exclui o histórico.** |

Nenhuma ferramenta aceita credenciais, caminho de perfil ou controles de exclusão avulsos. Faça uma operação por vez. Ajuste o tempo limite da ferramenta no cliente acima da duração da consulta mais o tempo de abertura e fechamento do Chrome. Se houver timeout, inspecione a conversa antes de repetir.

### Configuração genérica via npx

Ajuste o UUID e, se necessário, acrescente `NOTEBOOKLM_BROWSER_HOME` a `env`. O nome da chave raiz depende do cliente. Estes exemplos orientam a configuração e não representam homologação dos clientes.

```json
{
  "mcpServers": {
    "notebooklm-browser": {
      "command": "npx",
      "args": ["--yes", "--package=notebooklm-browser-mcp-cli@0.1.1", "nlm-browser-mcp"],
      "env": {
        "NOTEBOOKLM_BROWSER_IDS": "11111111-2222-3333-4444-555555555555"
      }
    }
  }
}
```

- **Linux** — confira se o `PATH` do cliente inclui Node.js e `npx`. É possível informar o caminho absoluto retornado por `command -v npx`.
- **Windows** — se o cliente exigir um interpretador para `npx.cmd`, use `"command": "cmd.exe"` e `"args": ["/d", "/c", "npx.cmd", "--yes", "--package=notebooklm-browser-mcp-cli@0.1.1", "nlm-browser-mcp"]`. Mantenha os argumentos fixos e sob controle do operador.
- **Instalação global** — use `"command": "nlm-browser-mcp"` com `"args": []` se o executável estiver no `PATH` do cliente. No Windows, aplique a mesma adaptação para `nlm-browser-mcp.cmd` se necessário.
- **Instalação local com versão fixada** — use `"command": "node"` e `"args": ["C:/projetos/consulta/node_modules/notebooklm-browser-mcp-cli/dist/mcp.js"]`. No Linux, ajuste o caminho absoluto, por exemplo `/opt/consulta/node_modules/notebooklm-browser-mcp-cli/dist/mcp.js`. Essa opção evita downloads durante a inicialização.

### Configuração por cliente

- [GitHub Copilot no IntelliJ IDEA](https://docs.github.com/en/copilot/how-tos/copilot-in-your-ide/customize-copilot/extend-copilot-with-tools-and-context/extend-copilot-chat-with-mcp?tool=jetbrains) — em **Add MCP Tools**, abra `mcp.json` e troque a chave raiz `mcpServers` por `servers` no exemplo. Confira se a política da organização permite MCP.
- [VS Code](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) — para a configuração gerenciada pelo editor em `.vscode/mcp.json`, use a chave raiz `servers` e acrescente `"type": "stdio"` ao lado de `command`. Evite versionar identificadores privados.
- [Claude Desktop](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop) — em versões com [configuração manual de servidores locais](https://modelcontextprotocol.io/docs/develop/connect-local-servers), use `mcpServers` em `claude_desktop_config.json`.
- [Codex](https://developers.openai.com/codex/mcp/) — no arquivo de usuário `~/.codex/config.toml`, use a sintaxe TOML abaixo. O exemplo reserva 60 segundos para iniciar o servidor e 720 para executar cada ferramenta.

```toml
[mcp_servers.notebooklm-browser]
command = "npx"
args = ["--yes", "--package=notebooklm-browser-mcp-cli@0.1.1", "nlm-browser-mcp"]
startup_timeout_sec = 60
tool_timeout_sec = 720

[mcp_servers.notebooklm-browser.env]
NOTEBOOKLM_BROWSER_IDS = "11111111-2222-3333-4444-555555555555"
```

## Biblioteca Node.js

A versão do contrato é `apiVersion = 1`. A biblioteca expõe `login`, `check`, `inspect`, `query`, `recover` e `BrowserFailure`. Cabe ao aplicativo validar os notebooks permitidos e proteger seu diário de operações. A biblioteca não lê o banco de dados nem o arquivo de ambiente do aplicativo.

**ESM** — salve em `consulta.mjs` após a instalação local. O exemplo envia uma pergunta com o perfil já autenticado e preserva o histórico.

```js
import { query } from 'notebooklm-browser-mcp-cli';

const result = await query(
  {
    notebookId: '11111111-2222-3333-4444-555555555555',
    question: 'Quais regras as fontes descrevem?',
    timeoutSeconds: 300
  },
  { history: 'continue', headless: true }
);

if (result.status === 'success') {
  if (result.partial) console.warn('Confira a resposta na interface.');
  console.log(result.answer);
} else {
  console.error(result.category);
  process.exitCode = 1;
}
```

**TypeScript** — em `consulta.mts`, com resolução `NodeNext` e modo `strict`, receba explicitamente o identificador autorizado e o sinal de cancelamento.

```ts
import { query, type ConsultationRequest, type Session } from 'notebooklm-browser-mcp-cli';

export async function consultar(notebookId: string, question: string, signal: AbortSignal) {
  const request: ConsultationRequest = { notebookId, question, timeoutSeconds: 300 };
  const session: Session = { history: 'continue', headless: true, signal };
  return query(request, session);
}
```

Em chamadas diretas sem plano de fontes, a limpeza automática em `fresh` fica desativada por padrão. A opção `clearHistoryOnFresh: true` na sessão autoriza a exclusão e é ignorada em `continue` e com plano de fontes. Planos exigem `fresh`. Só o aplicativo que administra a preparação pode anexar o plano e uma função local de autorização, reavaliada imediatamente antes da ação destrutiva. A recuperação com `recover` exige confirmação do operador e produz uma resposta parcial.

## Segurança e privacidade

- Trate o perfil dedicado como uma credencial. Não compartilhe cookies nem reutilize o perfil pessoal. Mantenha o perfil fora do repositório e de pastas sincronizadas.
- Proteja perguntas, fontes, respostas, citações e logs. Considere o conteúdo retornado como dados externos. Antes de conectar um cliente MCP, confira quem poderá ler os resultados e acionar as ferramentas.
- Autorize separadamente a exclusão de histórico, o uso da Web e do Drive e a alteração persistente do tamanho da resposta. Cancelar uma chamada não desfaz uma ação já executada.

## Instalação pela GitHub Release

Prefira o npm quando a versão aprovada estiver no registro. Para auditar o arquivo distribuído ou instalar a partir de uma versão arquivada, baixe o `.tgz`, `SHA256SUMS` e `manifest.json` da mesma [GitHub Release](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/releases). A versão **0.1.0** já tem [release no GitHub](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/releases/tag/v0.1.0) e não oferece `--version`. Ajuste a versão abaixo quando a **0.1.1** estiver disponível.

Abra o PowerShell 7 na pasta nova contendo os três arquivos. Verifique o hash antes da instalação. O npm ainda precisa resolver as dependências.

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
npm exec --offline -- nlm-browser --help
```

No Linux, confira os arquivos com `sha256sum -c SHA256SUMS` antes de instalar. O manifesto identifica a versão da API, a versão do Playwright e os hashes SHA-256 dos arquivos JavaScript. Guarde o pacote para futuras instalações pelo lockfile.

## Solução de problemas

| Resultado | Próxima ação |
| --- | --- |
| Pacote ausente no registro | Confira a versão aprovada e o registro. Use uma release verificada se o pacote ainda não foi publicado. |
| MCP sem dependências opcionais | Reinstale com `--include=optional` no mesmo local. Confira o executável e o ambiente do cliente. |
| `browser_auth` | Confira o acesso no Chrome com o perfil dedicado, saia do navegador e rode `check` novamente. |
| `notebook_not_allowed` | Confira o UUID e a lista `NOTEBOOKLM_BROWSER_IDS` no cliente MCP. Reinicie o servidor após alterar o ambiente. |
| `browser_busy` | Aguarde o fim da operação anterior. Verifique se o Chrome dedicado está fechado. |
| `browser_sources` | Verifique se o notebook autorizado tem fontes e se todas estão selecionadas. |
| `browser_history_unstable` | Aguarde a conversa terminar de carregar e confirme o histórico na interface. |
| `browser_timeout` ou interrupção | Antes de repetir, confira se a pergunta já apareceu na conversa. Uma nova chamada em `fresh` pode apagar a resposta anterior. |

## Desenvolvimento

No checkout do código-fonte, use os comandos abaixo. O teste de distribuição instala o pacote em consumidores temporários. A homologação autenticada é separada e exige um notebook autorizado.

```sh
npm ci --include=optional --ignore-scripts
npm run typecheck
npm run build
npm test
npm run test:package
```

Para testar a interface com HTML sintético e Chrome local, execute `npm run test:dom`. A variável `SMOKE_CHROMIUM` aceita o caminho de um Chromium de testes sem alterar o navegador das consultas. Consulte os roteiros para [tamanho da resposta](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/blob/main/docs/h16-tamanho-resposta.md) (`npm run test:h16`) e [Web e Drive](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/blob/main/docs/h17-apps.md) (`npm run test:h17`).

### Desempenho

As consultas bem-sucedidas incluem `browser_capture.timing_ms`. O campo `query_total` inclui abrir e fechar o Chrome. O campo `wait_for_answer` inclui a espera pela interface do NotebookLM, a rede e a geração da resposta. A interface não informa o tempo exclusivo do modelo.

`browser_capture.prepare_ms` detalha a preparação, incluindo a navegação, as verificações de histórico e a recarga após exclusão. Esses tempos já estão incluídos em `timing_ms.prepare`. Em `browser_capture.navigation_ms`, confira o início da navegação, o carregamento do documento e a confirmação do campo de pergunta na abertura (`open`) e na recarga após exclusão automática (`reload`). Evite somar esses valores novamente ao total. A CLI e o MCP usam o mesmo fluxo.

O campo `browser_capture.history_samples` informa o número de leituras do histórico, o tempo dessas leituras e o das verificações realizadas durante a espera.

Execute `npm run test:h18` para comparar a CLI e o MCP com respostas locais imediatas. O [roteiro H18](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/blob/main/docs/h18-desempenho.md) explica as medidas, a simulação de 61 segundos e o teste de citações.

## Distribuição e releases

`npm pack` compila o projeto e gera um pacote local. Para preparar uma release, siga o [guia operacional de publicação npm](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/blob/main/docs/publicacao-npm.md). Use `npm run release:prepare` para gerar os artefatos em `release/` e `npm run release:verify` para verificá-los. Preserve o mesmo arquivo para teste, publicação e distribuição no GitHub. A primeira publicação npm da versão 0.1.1 cabe ao mantenedor.

## Licença

[MIT](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/blob/main/LICENSE) © Jezreel Láu.

A automação e os testes de DOM vieram do [notebooklm-codebase-sync em 8983362](https://github.com/jezreel8858/notebooklm-codebase-sync/tree/8983362ce5cd547d19f4d757edb9984bdb6937ff). Este pacote funciona de forma independente. O repositório de origem continua responsável por reservas, evidências, autorização, sanitização e recuperação de seus workflows.
