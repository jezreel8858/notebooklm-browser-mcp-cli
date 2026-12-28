# NotebookLM Browser MCP CLI

[![npm](https://img.shields.io/npm/v/notebooklm-browser-mcp-cli)](https://www.npmjs.com/package/notebooklm-browser-mcp-cli)
[![Node.js ≥ 22.18.0](https://img.shields.io/badge/Node.js-%3E%3D22.18.0-417E38)](https://nodejs.org/)
[![CI da main](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/actions/workflows/test.yml)
[![Licença MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/blob/main/LICENSE)

**Consulte seus notebooks pelo terminal, por um assistente de IA ou pelo seu aplicativo Node.js.** O pacote usa o Playwright para abrir o Google Chrome com um perfil dedicado e devolve a resposta em Markdown, referências e diagnósticos em JSON.

**Novidade da versão 0.1.3.** Liste as fontes na CLI ou no MCP e escolha quais usar em cada pergunta. Use `current` para manter a seleção do notebook, `selected` para escolher por ID ou nome e `all` para consultar todas. Quando muda a seleção, o adaptador tenta restaurá-la e confere o resultado em uma segunda aba.

[Início rápido](#início-rápido) · [CLI](#cli) · [Seleção de fontes](#seleção-de-fontes) · [Servidor MCP](#servidor-mcp-por-stdio) · [Node.js](#biblioteca-nodejs) · [Instalação](#instalação) · [Solução de problemas](#solução-de-problemas)

> [!WARNING]
> **Por padrão, uma consulta pela CLI ou pelo MCP exclui o histórico de conversa do notebook antes do envio.**
> Para manter as mensagens e usá-las como contexto, passe `--continue` na CLI ou `"history": "continue"` no MCP. Todos os exemplos de consulta abaixo preservam a conversa.

Esta integração é independente e não oficial, sem vínculo com o Google. O pacote consulta notebooks existentes. A criação de notebooks, a publicação de fontes e a seleção de modelo ficam fora do escopo. Mudanças na interface podem afetar a captura. Confira as referências nas fontes originais.

## Início rápido

Você precisa de **Node.js 22.18.0 ou superior**, npm, **Google Chrome** instalado separadamente e uma conta autorizada a usar automação. Tenha um notebook com fontes que você possa consultar.

### 1. Instale e entre na conta

Se quiser mudar a pasta padrão, [configure o perfil do Chrome](#perfil-do-chrome) antes do login. Em um terminal interativo, instale o [pacote do npm](https://www.npmjs.com/package/notebooklm-browser-mcp-cli) e abra o Chrome.

```sh
npm install -g --include=optional notebooklm-browser-mcp-cli@0.1.3
nlm-browser --version
nlm-browser login
```

Faça login manualmente no Chrome, abra o notebook e deixe pelo menos uma fonte marcada. Volte ao terminal e pressione **Enter** para fechar o navegador. É normal receber `not_verified` no campo `authentication`. O próximo passo confirma o acesso.

### 2. Liste as fontes e verifique o notebook

Substitua o UUID fictício pelo identificador de `https://notebook.google.com/notebook/<uuid>`. A CLI também aceita a URL completa. A listagem e o diagnóstico são operações de leitura e não enviam perguntas.

```sh
nlm-browser sources 11111111-2222-3333-4444-555555555555
nlm-browser check 11111111-2222-3333-4444-555555555555 --continue --source-mode current
```

Na listagem, confira quais fontes têm `selected: true`. O modo `current` usa as fontes marcadas ao abrir o notebook. Para escolher outras, veja [Seleção de fontes](#seleção-de-fontes).

No diagnóstico, confirme que `status` é `ready` e `query_submitted` é `false`. Em caso de erro, consulte [Solução de problemas](#solução-de-problemas). Para usar um assistente de IA, você já pode [configurar o servidor MCP](#servidor-mcp-por-stdio).

### 3. Faça a primeira pergunta

Escolha o exemplo do seu terminal e substitua o UUID pelo mesmo identificador usado no diagnóstico. Os exemplos preservam a conversa e a preferência de tamanho da resposta. A consulta desliga a Web e o Google Drive no menu de apps conectados. [Veja como ajustar essas opções](#opções-de-consulta).

**PowerShell 7**

```powershell
$id = '11111111-2222-3333-4444-555555555555'
$resposta = 'Quais são os três principais riscos do projeto? Cite as fontes.' |
    nlm-browser query $id --continue --source-mode current |
    ConvertFrom-Json
if ($LASTEXITCODE -ne 0) {
    $resposta | Format-List category, before_submit, history_clear, response_length, check_sources
    throw 'Inspecione a conversa antes de repetir a consulta.'
}
$resposta | Format-List status, partial, answer, references
```

**Bash**

```bash
id='11111111-2222-3333-4444-555555555555'
printf '%s\n' 'Quais são os três principais riscos do projeto? Cite as fontes.' |
  nlm-browser query "$id" --continue --source-mode current
```

Leia a resposta em `answer` e confira as citações em `references`. Se `partial` for `true`, abra a conversa no Chrome para revisar o que foi capturado.

## CLI

| Tarefa | CLI | Ferramenta MCP |
| --- | --- | --- |
| Entrar na conta | `nlm-browser login` | Login manual pela CLI |
| [Listar fontes](#seleção-de-fontes) | `nlm-browser sources <uuid>` | `notebook_sources` com `notebookId` |
| Verificar a seleção atual | `nlm-browser check <uuid> --continue --source-mode current` | `notebook_check` com `history: "continue"` e `sourceMode: "current"` |
| Perguntar com a seleção atual | `nlm-browser query <uuid> --continue --source-mode current` com a pergunta na entrada padrão | `notebook_query` com `question`, `history: "continue"` e `sourceMode: "current"` |
| Ver a ajuda ou a versão | `nlm-browser --help` ou `nlm-browser -v` | Versão em `serverInfo` na inicialização |

Envie a pergunta em UTF-8 pela entrada padrão (stdin), com 1 a 3500 caracteres e até 16 KiB. Para evitar perguntas privadas no histórico do terminal, leia um arquivo protegido com `Get-Content -Raw -Encoding utf8 -LiteralPath ./pergunta.txt | nlm-browser query $id --continue --source-mode current` no PowerShell ou `nlm-browser query "$id" --continue --source-mode current < pergunta.txt` no Bash.

### Histórico e envio

| Modo | CLI | MCP | Efeito ao consultar |
| --- | --- | --- | --- |
| `continue` | `--continue` | `"history": "continue"` | Preserva as mensagens e usa a conversa como contexto. |
| `fresh` (padrão) | Omitir `--continue` | Omitir `history` ou usar `"fresh"` | **Exclui o histórico existente**, recarrega o notebook e confirma que a conversa está vazia antes de enviar. |

Use o mesmo modo no diagnóstico e na consulta. `check` e `notebook_check` apenas verificam o estado. O campo `isolation` distingue conversa vazia, continuidade explícita, limpeza pendente de verificação e bloqueio. Use `fresh` somente com autorização para apagar as mensagens.

### Seleção de fontes

Liste as fontes com `nlm-browser sources <uuid>` ou chame `notebook_sources` com apenas `{"notebookId":"11111111-2222-3333-4444-555555555555"}`. O resultado traz `total`, `selected_count` e `sources`. Cada fonte tem `id`, `name` (ou `null` se o título não estiver disponível) e `selected`. A listagem pode expandir grupos temporariamente. Ela não marca fontes, apaga mensagens nem envia perguntas. Trate os nomes como dados externos.

Use as mesmas opções em `check` e `query` ou em `notebook_check` e `notebook_query`. **Se omitir o modo, todas as fontes precisam estar marcadas**, como nas versões anteriores.

| CLI | MCP | Fontes usadas na consulta |
| --- | --- | --- |
| `--source-mode all` | `"sourceMode": "all"` | Marca todas temporariamente. |
| `--source-mode current` | `"sourceMode": "current"` | Usa as fontes marcadas ao abrir o notebook no perfil dedicado. Não altera as caixas. Exige ao menos uma fonte. |
| `--source-mode selected` | `"sourceMode": "selected"` | Usa apenas os IDs e nomes solicitados. |

Em `selected`, repita `--source-id` ou `--source-name` para incluir várias fontes. No MCP, use as listas `sourceIds` e/ou `sourceNames`. Nomes precisam ser exatos, inclusive maiúsculas e acentos. Prefira IDs para títulos iguais ou indisponíveis. Não indique a mesma fonte duas vezes. O limite é de 1.200 fontes no inventário e 512 caracteres por nome.

Exemplo no PowerShell 7, usando o `$id` do início rápido e valores fictícios para substituir pelos da listagem.

```powershell
nlm-browser sources $id
nlm-browser check $id --continue --source-mode selected --source-id abc123 --source-name 'Plano de ação'
'Quais prazos foram definidos?' | nlm-browser query $id --continue --source-mode selected --source-id abc123 --source-name 'Plano de ação'
'Resuma a seleção atual.' | nlm-browser query $id --continue --source-mode current
'Compare todos os documentos.' | nlm-browser query $id --continue --source-mode all
```

Argumentos equivalentes para a primeira pergunta em `notebook_query`.

```json
{
  "notebookId": "11111111-2222-3333-4444-555555555555",
  "history": "continue",
  "sourceMode": "selected",
  "sourceIds": ["abc123"],
  "sourceNames": ["Plano de ação"],
  "question": "Quais prazos foram definidos?"
}
```

Com modo explícito, o diagnóstico mostra a quantidade de fontes marcadas em `observation.selected_sources` e os IDs previstos em `observation.source_request.requested_ids`, sem aplicar mudanças. A consulta resolve os seletores novamente, verifica os IDs antes de enviar e tenta restaurar a seleção original ao terminar, inclusive após falha. Evite mudar as fontes durante uma operação.

Em `browser_capture.source_selection`, confira `mode`, `selected_ids` e `restoration`. O estado `UNCHANGED` indica que a consulta não precisou mudar as caixas. Quando a seleção muda, o adaptador mantém a aba original aberta e confere o inventário e a seleção em uma segunda aba do mesmo perfil antes de informar `RESTORED`. Essa leitura pode levar alguns segundos e não envia outra pergunta. Se a confirmação falhar, uma resposta já obtida vem com `partial: true` e `CHECK_REQUIRED`. Em caso de erro, procure `check_sources: true`. Confira as caixas com a listagem ou na interface antes de prosseguir.

**A seleção não muda a política de histórico.** Em `continue`, mensagens anteriores ainda podem conter informações de outras fontes. Em `fresh`, a exclusão do histórico pode ocorrer mesmo se uma falha posterior impedir o envio. Confira `history_clear` antes de repetir. Web e Drive têm controles independentes.

### Opções de consulta

| CLI | MCP e biblioteca Node.js | Se você omitir a opção |
| --- | --- | --- |
| `--timeout 300` | `timeoutSeconds`, inteiro de 30 a 600 | A CLI e o MCP usam 300 segundos. Informe o valor na biblioteca. |
| `--web-search` | `webSearch: true` | Desliga a pesquisa na Web. |
| `--google-drive` | `googleDrive: true` | Desliga o acesso ao Drive nos apps conectados. |
| `--response-length longer` | `responseLength` aceita `default`, `longer` ou `shorter` | Mantém a preferência salva no notebook. |

Por exemplo, no PowerShell, para permitir pesquisa na Web e salvar a preferência por respostas mais longas, use o `$id` do início rápido.

```powershell
'Quais prazos as fontes mencionam?' |
    nlm-browser query $id --continue --source-mode current --web-search --response-length longer
```

<details>
<summary>Como funcionam a Web, o Google Drive e o tamanho da resposta</summary>

**Web e Google Drive.** Em cada consulta, o adaptador verifica os dois interruptores no menu de apps conectados. Você pode combinar `--web-search` e `--google-drive`. O adaptador não conecta contas nem altera a lista de fontes. Desligar o Drive mantém os documentos já adicionados ao notebook.

O NotebookLM pode manter os interruptores na posição usada na última consulta. O adaptador reaplica as duas escolhas antes do próximo envio. `browser_capture.external_sources` registra `web_search`, `google_drive` e `state: "verified"`. Esses campos confirmam o estado da interface. O modelo pode responder sem usar os serviços permitidos.

**Tamanho da resposta.** O valor `default` seleciona **Padrão**, `longer` seleciona **Mais longa** e `shorter` seleciona **Mais curta**. Um valor explícito pode alterar a preferência para consultas futuras. Use essa opção somente com autorização. A quantidade de palavras pode variar.

O adaptador salva a preferência quando necessário e reabre a janela para conferir a mudança. Quando você solicita o ajuste, `browser_capture.response_length` registra `previous`, `requested` e `state: "verified"` em caso de sucesso. Em caso de erro, `response_length` na raiz pode indicar `saving` (tentativa de salvar sem confirmação) ou `unverified` (falha na conferência).

</details>

### Como interpretar o resultado

- **Código 0** indica sucesso do comando. Em `query`, confira `status`, `notebookId`, `answer`, `references` e `browser_capture`. Se `partial` for verdadeiro, revise a resposta na tela. Pode haver trechos truncados, conteúdo recuperado ou divergências de captura.
- **Código 1** indica falha operacional. **Código 2** indica argumentos inválidos. Leia `category` no JSON de stdout. A ajuda de uso em caso de erro vai para stderr.
- `before_submit: true` indica falha antes da tentativa de envio. Mesmo assim, o histórico ou as configurações podem ter mudado. Confira `history_clear`, `response_length` e a interface. Em erro ou cancelamento sem essa indicação, verifique se a pergunta já apareceu no notebook.
- Cada chamada tenta enviar uma vez. A CLI e o MCP não mantêm diário entre chamadas. Repetir um comando pode duplicar a pergunta ou apagar a resposta anterior.

O adaptador usa o botão **Copiar** da resposta final e entrega o Markdown original em `answer` quando a comparação com a tela passa. Confira `browser_capture.format`, `native_markdown` e `limitations`. As citações continuam em `references` mesmo quando a cópia omite os marcadores. Veja as prévias por número em `browser_capture.citations` e o alcance em `citation_mapping`. Para tabelas com separadores escapados pela biblioteca, `table_repair` conserva o original. Consulte os [critérios de captura](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/blob/main/docs/captura.md).

## Servidor MCP por stdio

Faça o [login e o diagnóstico](#início-rápido) no mesmo ambiente do cliente. O executável `nlm-browser-mcp` se comunica pela entrada e saída padrão. O cliente inicia o processo localmente.

1. Escolha a configuração do seu cliente. Se já houver outros servidores, acrescente apenas a entrada `notebooklm-browser`.
2. Substitua o UUID em `NOTEBOOKLM_BROWSER_IDS`. Para autorizar vários notebooks, separe os UUIDs por vírgula. **Uma lista ausente, vazia ou inválida bloqueia todos os notebooks.** Essa restrição é exclusiva do MCP.
3. Se você personalizou `NOTEBOOKLM_BROWSER_HOME`, inclua o mesmo valor em `env`. Reinicie o servidor depois de alterar a configuração. Mantenha identificadores privados fora do Git.

### Configuração por cliente

Os exemplos usam `npx` com a versão fixada. São orientações de configuração, sem homologação de cada cliente.

<details>
<summary><strong>GitHub Copilot no IntelliJ IDEA</strong> · mcp.json</summary>

No [GitHub Copilot no IntelliJ IDEA](https://docs.github.com/en/copilot/how-tos/copilot-in-your-ide/customize-copilot/extend-copilot-with-tools-and-context/extend-copilot-chat-with-mcp?tool=jetbrains), abra **Add MCP Tools** em modo agente e edite `mcp.json`. Confira se a política da organização permite MCP.

```json
{
  "servers": {
    "notebooklm-browser": {
      "command": "npx",
      "args": ["--yes", "--package=notebooklm-browser-mcp-cli@0.1.3", "nlm-browser-mcp"],
      "env": {
        "NOTEBOOKLM_BROWSER_IDS": "11111111-2222-3333-4444-555555555555"
      }
    }
  }
}
```

</details>

<details>
<summary><strong>VS Code</strong> · mcp.json</summary>

Use a [configuração de servidores do VS Code](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) no perfil do usuário ou em `.vscode/mcp.json`.

```json
{
  "servers": {
    "notebooklm-browser": {
      "type": "stdio",
      "command": "npx",
      "args": ["--yes", "--package=notebooklm-browser-mcp-cli@0.1.3", "nlm-browser-mcp"],
      "env": {
        "NOTEBOOKLM_BROWSER_IDS": "11111111-2222-3333-4444-555555555555"
      }
    }
  }
}
```

</details>

<details>
<summary><strong>Codex</strong> · config.toml</summary>

No [Codex](https://developers.openai.com/codex/mcp/), use o arquivo de usuário `~/.codex/config.toml`. O exemplo reserva 60 segundos para iniciar o servidor e 720 para executar cada ferramenta.

```toml
[mcp_servers.notebooklm-browser]
command = "npx"
args = ["--yes", "--package=notebooklm-browser-mcp-cli@0.1.3", "nlm-browser-mcp"]
startup_timeout_sec = 60
tool_timeout_sec = 720

[mcp_servers.notebooklm-browser.env]
NOTEBOOKLM_BROWSER_IDS = "11111111-2222-3333-4444-555555555555"
```

</details>

<details>
<summary><strong>Claude Desktop</strong> · claude_desktop_config.json</summary>

No [Claude Desktop](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop), use a [configuração manual de servidores locais](https://modelcontextprotocol.io/docs/develop/connect-local-servers) em `claude_desktop_config.json` quando disponível.

```json
{
  "mcpServers": {
    "notebooklm-browser": {
      "command": "npx",
      "args": ["--yes", "--package=notebooklm-browser-mcp-cli@0.1.3", "nlm-browser-mcp"],
      "env": {
        "NOTEBOOKLM_BROWSER_IDS": "11111111-2222-3333-4444-555555555555"
      }
    }
  }
}
```

</details>

<details>
<summary>Windows, Linux e alternativas ao npx</summary>

- **Linux** — confira se o `PATH` do cliente inclui Node.js e `npx`. É possível informar o caminho absoluto retornado por `command -v npx`.
- **Windows** — se o cliente exigir um interpretador para `npx.cmd`, use `"command": "cmd.exe"` e `"args": ["/d", "/c", "npx.cmd", "--yes", "--package=notebooklm-browser-mcp-cli@0.1.3", "nlm-browser-mcp"]`. Mantenha os argumentos fixos e sob controle do operador.
- **Instalação global** — use `"command": "nlm-browser-mcp"` com `"args": []` se o executável estiver no `PATH` do cliente. No Windows, aplique a mesma adaptação para `nlm-browser-mcp.cmd` se necessário.
- **Instalação local com versão fixada** — use `"command": "node"` e `"args": ["C:/projetos/consulta/node_modules/notebooklm-browser-mcp-cli/dist/mcp.js"]`. No Linux, ajuste o caminho absoluto, por exemplo `/opt/consulta/node_modules/notebooklm-browser-mcp-cli/dist/mcp.js`. Essa opção evita downloads durante a inicialização.

</details>

### Primeira chamada MCP

Confirme que o cliente lista `notebook_sources`, `notebook_check` e `notebook_query`. Use somente o UUID no campo `notebookId`. Comece com `notebook_sources` para conferir a lista em `structuredContent.sources`.

```json
{
  "notebookId": "11111111-2222-3333-4444-555555555555"
}
```

Use `notebook_check` para verificar a seleção atual. Tanto a listagem quanto o diagnóstico são somente leitura (`readOnlyHint=true`).

```json
{
  "notebookId": "11111111-2222-3333-4444-555555555555",
  "history": "continue",
  "sourceMode": "current"
}
```

Quando o resultado indicar `ready`, envie os argumentos abaixo a `notebook_query`. **Omitir `history` permite a exclusão da conversa.** A ferramenta declara `destructiveHint=true` e `idempotentHint=false`.

```json
{
  "notebookId": "11111111-2222-3333-4444-555555555555",
  "history": "continue",
  "sourceMode": "current",
  "question": "Quais são os três principais riscos do projeto? Cite as fontes.",
  "timeoutSeconds": 300
}
```

Leia `structuredContent.answer` e confira `structuredContent.browser_capture.source_selection`. Veja [Seleção de fontes](#seleção-de-fontes) para usar `selected` ou `all`. As [opções de consulta](#opções-de-consulta) também permitem ajustar `responseLength`, `webSearch` e `googleDrive`. Nenhuma ferramenta aceita credenciais ou caminhos de perfil.

Faça uma operação por vez. Reserve no cliente tempo suficiente para a consulta e para abrir e fechar o Chrome. Se o tempo se esgotar, inspecione a conversa antes de repetir.

## Biblioteca Node.js

A versão do contrato é `apiVersion = 1`. A biblioteca expõe `login`, `listSources`, `check`, `inspect`, `query`, `recover` e `BrowserFailure`. Cabe ao aplicativo validar os notebooks permitidos e proteger seu diário de operações. A biblioteca não lê o banco de dados nem o arquivo de ambiente do aplicativo.

**ESM** — salve em `consulta.mjs` após a [instalação local](#instalação-local). O exemplo envia uma pergunta com o perfil já autenticado e preserva o histórico.

```js
import { query } from 'notebooklm-browser-mcp-cli';

const result = await query(
  {
    notebookId: '11111111-2222-3333-4444-555555555555',
    question: 'Quais regras as fontes descrevem?',
    timeoutSeconds: 300
  },
  { history: 'continue', sourceMode: 'current', headless: true }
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
  const session: Session = { history: 'continue', sourceMode: 'current', headless: true, signal };
  return query(request, session);
}
```

Use `await listSources(notebookId, session)` para obter a lista de fontes. Passe `sourceMode`, `sourceIds` e `sourceNames` no argumento de sessão de `check`, `inspect` e `query`. Essas opções são incompatíveis com o inventário externo de `check` e `inspect` e com o plano explícito `sourcePlan` de `query`.

Em chamadas diretas sem plano de fontes, a limpeza automática em `fresh` fica desativada por padrão. A opção `clearHistoryOnFresh: true` na sessão autoriza a exclusão e é ignorada em `continue` e com plano de fontes. Planos exigem `fresh`. Só o aplicativo que administra a preparação pode anexar o plano e uma função local de autorização, reavaliada imediatamente antes da ação destrutiva. A recuperação com `recover` exige confirmação do operador e produz uma resposta parcial.

## Instalação

O [início rápido](#início-rápido) instala os dois executáveis globalmente. Para usar o MCP, mantenha as dependências opcionais `@modelcontextprotocol/sdk` e `zod`. A CLI e a biblioteca funcionam sem elas. A instalação não baixa o Chrome.

### Execução sob demanda

Como o pacote oferece dois executáveis, informe ao `npx` tanto o pacote quanto o comando desejado. O primeiro exemplo exibe a ajuda. O segundo inicia um servidor que aguarda um cliente por stdio e exige [configuração dos UUIDs permitidos](#servidor-mcp-por-stdio) para acessar notebooks.

```sh
npx --yes --package=notebooklm-browser-mcp-cli@0.1.3 nlm-browser --help
npx --yes --package=notebooklm-browser-mcp-cli@0.1.3 nlm-browser-mcp
```

### Instalação local

Na raiz do projeto Node.js, instale a versão exata e confira o executável local.

```sh
npm install --save-exact --include=optional --ignore-scripts notebooklm-browser-mcp-cli@0.1.3
npm exec --offline -- nlm-browser -v
```

Guarde o lockfile e use `npm ci --include=optional --ignore-scripts` para reproduzir a instalação. Nos exemplos, substitua `nlm-browser` por `npm exec --offline -- nlm-browser`.

### Atualização e remoção

Confira a versão disponível com `npm view notebooklm-browser-mcp-cli version`. Para atualizar, repita o comando de instalação com a versão aprovada e atualize também os argumentos do `npx` no cliente MCP. Reinicie o servidor e confira se o cliente lista `notebook_sources`.

Para remover a instalação global, use `npm uninstall -g notebooklm-browser-mcp-cli`. Para remover a dependência local, execute `npm uninstall notebooklm-browser-mcp-cli` na raiz do projeto. Remova também a configuração do servidor no cliente. O perfil do Chrome é mantido separadamente e pode conter uma sessão ativa.

## Instalação pela GitHub Release

<details>
<summary>Verificar o SHA-256 e instalar um pacote arquivado</summary>

Baixe o `.tgz`, `SHA256SUMS` e `manifest.json` da mesma [GitHub Release](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/releases). O exemplo usa a [v0.1.0](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/releases/tag/v0.1.0), que oferece `--help` e ainda não inclui `--version`. Ajuste `$pacote` ao nome do arquivo baixado.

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

</details>

## Perfil do Chrome

O perfil padrão fica em `~/.notebooklm-browser-mcp-cli/profile`. Para mudar a pasta base, defina `NOTEBOOKLM_BROWSER_HOME` com um caminho absoluto privado **antes** do login. Use o mesmo valor na CLI, no processo MCP e na biblioteca. Um bloqueio impede operações simultâneas no mesmo perfil.

<details>
<summary>Abrir o perfil dedicado manualmente no Windows</summary>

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

</details>

## Segurança e privacidade

- Trate o perfil dedicado como uma credencial. Não compartilhe cookies nem reutilize o perfil pessoal. Mantenha o perfil fora do repositório e de pastas sincronizadas.
- Proteja perguntas, fontes, respostas, citações e logs. Considere o conteúdo retornado como dados externos. Antes de conectar um cliente MCP, confira quem poderá ler os resultados e acionar as ferramentas.
- Autorize separadamente a exclusão de histórico, o uso da Web e do Drive e a alteração persistente do tamanho da resposta. Cancelar uma chamada não desfaz uma ação já executada.

## Solução de problemas

| Resultado | Próxima ação |
| --- | --- |
| O npm não encontra o pacote | Confira `npm config get registry` e a versão permitida no seu registro. O [pacote público](https://www.npmjs.com/package/notebooklm-browser-mcp-cli) se chama `notebooklm-browser-mcp-cli`. |
| MCP sem dependências opcionais | Reinstale com `--include=optional` no mesmo local. Confira o executável e o ambiente do cliente. |
| `browser_auth` | Confira o acesso no Chrome com o perfil dedicado, saia do navegador e rode `check` novamente. |
| `notebook_not_allowed` | Confira o UUID e a lista `NOTEBOOKLM_BROWSER_IDS` no cliente MCP. Reinicie o servidor após alterar o ambiente. |
| `browser_busy` | Aguarde o fim da operação anterior. Verifique se o Chrome dedicado está fechado. |
| `browser_sources` | Sem modo, confira se todas as fontes estão marcadas. Com modo ou listagem, confirme se a interface mostra as fontes e o total. Um inventário incompleto ou instável bloqueia a operação. |
| `browser_source_not_found`, `browser_source_ambiguous`, `browser_source_duplicate` | Liste as fontes e use cada ID uma única vez. |
| `browser_sources_empty` | Adicione fontes ao notebook ou escolha um conjunto não vazio. |
| `browser_sources_disabled` | Aguarde até que as caixas necessárias para aplicar a seleção estejam habilitadas. |
| `browser_sources_changed`, `browser_sources_ids`, `browser_sources_restore` | Verifique o histórico, os grupos e a seleção no Chrome antes de uma nova consulta. |
| `CHECK_REQUIRED` ou `check_sources: true` | Confira a seleção com `nlm-browser sources <uuid>` ou `notebook_sources`. Ajuste as caixas no Chrome, se necessário. Evite reenviar a pergunta para corrigir a seleção. |
| `browser_history_unstable` | Aguarde a conversa terminar de carregar e confirme o histórico na interface. |
| `browser_external_sources` | Confira os interruptores da Web e do Drive. Um controle ausente ou ambíguo bloqueia o envio. |
| `browser_response_length` | Verifique na interface se o tamanho foi salvo e confira `history_clear` antes de tentar novamente. |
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

Após o build, `node --test test/sources.smoke.mjs` verifica listagem, diagnóstico, consultas e restauração na CLI e no MCP com um notebook simulado em Chrome offline.

### Desempenho

As consultas bem-sucedidas incluem `browser_capture.timing_ms`. O campo `query_total` inclui abrir e fechar o Chrome. O campo `wait_for_answer` inclui a espera pela interface do NotebookLM, a rede e a geração da resposta. A interface não informa o tempo exclusivo do modelo.

`browser_capture.prepare_ms` detalha a preparação, incluindo a navegação, as verificações de histórico e a recarga após exclusão. Esses tempos já estão incluídos em `timing_ms.prepare`. Em `browser_capture.navigation_ms`, confira o início da navegação, o carregamento do documento e a confirmação do campo de pergunta na abertura (`open`) e na recarga após exclusão automática (`reload`). Evite somar esses valores novamente ao total. A CLI e o MCP usam o mesmo fluxo.

O campo `browser_capture.history_samples` informa o número de leituras do histórico, o tempo dessas leituras e o das verificações realizadas durante a espera.

Execute `npm run test:h18` para comparar a CLI e o MCP com respostas locais imediatas. O [roteiro H18](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/blob/main/docs/h18-desempenho.md) explica as medidas, a simulação de 61 segundos e o teste de citações.

## Distribuição e releases

`npm pack` compila o projeto e gera um pacote local. Para preparar uma release, siga o [guia operacional de publicação npm](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/blob/main/docs/publicacao-npm.md). Use `npm run release:prepare` para gerar os artefatos em `release/` e `npm run release:verify` para verificá-los. Preserve o mesmo arquivo para teste, publicação e distribuição no GitHub.

## Licença

[MIT](https://github.com/jezreel8858/notebooklm-browser-mcp-cli/blob/main/LICENSE) © Jezreel Láu.

A automação e os testes de DOM vieram do [notebooklm-codebase-sync em 8983362](https://github.com/jezreel8858/notebooklm-codebase-sync/tree/8983362ce5cd547d19f4d757edb9984bdb6937ff). Este pacote funciona de forma independente. O repositório de origem continua responsável por reservas, evidências, autorização, sanitização e recuperação de seus workflows.
