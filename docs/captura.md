# Captura da resposta no navegador

A automação navega até o notebook pelo UUID, confere o destino, aguarda o histórico estabilizar e verifica o estado das fontes. Antes do clique, compara a pergunta inteira e a sequência de mensagens. Depois do clique, aceita somente uma nova resposta associada à pergunta e aguarda três leituras completas idênticas. A captura prefere o Markdown da ação nativa de copiar a resposta.

A implementação fica em `src/ui.ts`, `src/dom.ts`, `src/groups.ts`, `src/sources.ts` e `src/core.ts`. O host que integra o pacote pode combinar `inspect` com a pergunta da reserva para o diagnóstico `inspect-turn`.

## Perguntas numeradas e respostas estruturadas

Na pergunta, o leitor reconstrói os índices das listas decimais a partir de `ol`, `start`, `reversed` e `li[value]`. Cada item pertence à lista ancestral mais próxima. Quando há uma lista ordenada, só as variantes com numeração podem confirmar a pergunta inteira. Alterações nos números ou no texto impedem a correlação.

Na resposta, a mesma regra de associação entre itens e listas preserva marcadores mesmo com componentes intermediários. A leitura de tabelas separa células e linhas, inclusive quando apenas uma parte da tabela contém citações. O teste de DOM inclui listas aninhadas e uma tabela cujo cabeçalho e dados pertencem ao mesmo `tbody`.

## Markdown da resposta

Após as três leituras estáveis, a biblioteca confere novamente o destino, a pergunta, o turno e seu conteúdo. Usa **Copiar resposta de modelo para a área de transferência** uma vez no turno correlacionado. Ignora controles dentro do texto, de código ou de pensamentos. Se houver ambiguidade, não clica. A recuperação assistida só tenta copiar após a confirmação e a revalidação do turno. A recuperação continua parcial. As operações de inspeção e `check` não acionam a cópia.

Durante o clique, a página captura a escrita de texto com `writeText`, `write` ou o evento `copy` de um campo temporário. Não lê a área de transferência do sistema, não solicita permissões de leitura e não usa conteúdo anterior. Remove o observador e restaura os métodos no fim da tentativa, inclusive em timeout. O limite local é de três segundos, sujeito ao prazo restante da consulta. Não há reenvio para obter uma nova cópia.

O parser `marked` permite comparar o conteúdo do Markdown com a resposta visível sem executar HTML. A comparação considera texto, ordem, marcadores de lista e blocos de código com indentação. O DOM preserva separadamente os rótulos das citações. A interface pode omitir esses marcadores da cópia. Nesse caso, a biblioteca conserva o Markdown fornecido pelo botão, informa a omissão em `limitations` e entrega os marcadores observados em `references`.

| Campo | Interpretação |
|---|---|
| `format=native_markdown` e `native_markdown=COPIED` | `answer` contém exatamente o texto obtido do botão após a comparação. |
| `format=repaired_markdown` | A biblioteca escapou separadores literais e preservou a cópia original em `table_repair`. |
| `format=rendered_markdown` | A biblioteca reconstruiu a resposta a partir do DOM. |
| `native_markdown=MISMATCH` | Houve divergência ou a sintaxe impediu uma comparação segura. A cópia foi descartada. |
| `UNAVAILABLE`, `AMBIGUOUS`, `TIMEOUT`, `EMPTY` ou `TOO_LARGE` | A tentativa não produziu uma cópia utilizável. |
| `NOT_CHECKED` | Adaptador sem suporte à operação de cópia. |

Se a cópia falhar ou divergir sem reparo seguro, a consulta retorna a versão do DOM com `partial=true` e `capture_integrity=LIMITED`. Se o turno ou o destino mudar durante o clique, o adaptador interrompe a operação. A equivalência textual verificada não garante a exatidão dos fatos, a resolução dos links nem o mapeamento de citações. O texto continua sendo conteúdo externo e deve ser tratado como tal.

## Tabelas e Markdown

A biblioteca confere a largura de cada linha e compara o conteúdo por célula, ignorando os números de citação quando a cópia os omite. Um separador literal dentro de um trecho de código em linha pode criar colunas extras em Markdown. A R2 só insere a barra de escape se as crases estiverem pareadas e a linha voltar à largura esperada. O reparo abrange tabelas de primeiro nível. Blocos de código e quebras de linha ficam intactos.

Em `repaired_markdown`, `browser_capture.table_repair` registra `escaped_pipes`, `verified_against_dom` e `original_markdown`. Se a própria tela truncou a célula, a projeção da cópia original precisa coincidir com a tela. Nesse caso, a resposta fica marcada com `partial=true`, `capture_integrity=LIMITED` e `verified_against_dom=false`. Uma divergência sem reparo seguro usa a representação do DOM.

## Citações

`references` mantém todas as ocorrências na ordem da resposta. `browser_capture.citations` agrupa por número dentro do turno. Cada entrada traz `marker`, `source`, `reference_indices` a partir de zero, `status` e, quando disponível, `passage`. Os números podem representar documentos diferentes em outras respostas. Use o texto e as prévias como dados privados e externos.

A biblioteca posiciona o cursor sobre uma ocorrência de cada número na resposta final. Confere o rótulo, a unicidade do título entre as fontes, o aparecimento de uma nova prévia visível e o trecho estável. O adaptador pode tentar uma segunda ocorrência em caso de obstrução. O orçamento fica limitado ao tempo restante da consulta, com teto de 18 segundos e 256 KiB para os trechos. A consulta não é reenviada e nenhum link é aberto.

| `citation_mapping` | Alcance |
|---|---|
| `UI_VERIFIED` | Cada número tem título e trecho na prévia da interface. A sustentação de cada afirmação exige revisão. |
| `PARTIAL` | Pelo menos uma prévia ficou indisponível ou ambígua. Consulte o estado por número. |
| `NOT_CHECKED` | O adaptador não inspecionou as prévias. |
| `NOT_APPLICABLE` | Nenhum marcador foi observado. |

A integridade do texto e o mapeamento das citações são avaliações independentes. Uma resposta com `partial=false` ainda pode ter `citation_mapping=PARTIAL`.

## Isolamento da conversa

O diagnóstico `check` ou `notebook_check` é somente leitura. O campo `isolation` distingue histórico vazio (`EMPTY`), rota candidata (`REQUIRES_VERIFICATION`), uso da conversa existente (`CONTINUE`) e impedimento (`BLOCKED`). A rota `clear_history` com `can_clear=true` indica que a consulta poderá tentar limpar. Somente a consulta abre o menu, confere a ação e executa a exclusão.

Nas consultas da CLI e do MCP, `fresh` é o padrão e exclui o histórico anterior. Uma conversa vazia dispensa a exclusão. A opção `--continue` da CLI ou `history: "continue"` do MCP mantém as mensagens. Chamadas diretas da biblioteca preservam o comportamento anterior salvo escolha explícita da sessão. Planos de fontes vinculados continuam sob autorização do host.

Antes da limpeza automática, o adaptador verifica o destino, o rascunho, as fontes, a ordem dos turnos e a conclusão da resposta anterior. Confere o conteúdo novamente antes das ações. Usa o menu de configuração do notebook e exige o item específico de histórico. Se aparecer um diálogo, valida o título e a ação de confirmação. Após a limpeza aguarda a estabilização, recarrega o mesmo notebook uma vez e confere novamente os turnos e a seleção de fontes. Uma divergência interrompe o fluxo sem repetir a limpeza ou o envio.

Em caso de sucesso, `browser_capture.history` registra a rota, os totais removidos em `clearedUserTurns` e `clearedAnswers`, a presença da confirmação em `confirmationObserved` e a recarga verificada em `emptyAfterReload`. As contagens `previousUserTurns` e `previousAnswers` descrevem o estado usado para enviar a pergunta.

Em caso de erro, `history_clear` registra o último estágio conhecido da limpeza automática. Os valores `requested` e `confirming` indicam tentativas. `cleared` indica que os turnos desapareceram da interface e `verified_empty` indica histórico vazio após a recarga. Mesmo com `before_submit=true`, verifique o histórico antes de repetir uma operação interrompida.

## Compatibilidade com cartões de mensagem (DevTools)

A camada DOM utiliza uma raiz por turno (wrapper legado ou cartão/inner-content Material) e prioriza o corpo `data-testid="chat-message-text"` observado na interface. Na homologação do projeto de origem foram observados os cartões `.from-user-message-card-content` e `.to-user-message-card-content`, com um corpo por turno. `chat_layout` informa contagens por seletor, corpos sem classificação (com hints limitados de tags/classes ancestrais, sem conteúdo) e turnos ambíguos; `chat_layout_known` impede tratar esses casos como chat vazio. Em `inspect-turn`, a ausência de mensagens é observada por até 12 s antes de retornar; não prova que a pergunta não chegou ao servidor nem que o histórico foi apagado. O corpo final exclui `thinking-chain-view`, inclusive seus controles, código e citações. O texto de `pre > code` preserva as quebras e a indentação do Mermaid. O controle de copiar deve pertencer à resposta, não ao bloco de código ou pensamentos. A correlação integral, a autorização, o envio único, a reserva e a política de histórico não mudam. `previous_answer` e `inspected_turn` incluem contagem de Mermaid; nenhum resultado anterior é adotado automaticamente.

Na resposta, o adaptador separa marcadores numéricos do texto adjacente, por exemplo `TEST-123 [2]`, e preserva o rótulo acessível da citação. O botão de mostrar mais citações não conta como referência. Esses marcadores podem se repetir e não comprovam a identidade de cada fonte.

O teste `npm run test:dom` cobre cartões, correlação, seleção, resposta final, recuperação assistida e diagramas com páginas sintéticas. Uma mudança de layout que impeça a identificação dos turnos deve bloquear a consulta.
