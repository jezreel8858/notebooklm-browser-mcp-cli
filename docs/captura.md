# Captura da resposta no navegador

A automação navega até o notebook pelo UUID, confere o destino, aguarda o histórico estabilizar e verifica o estado das fontes. Antes do clique, compara a pergunta inteira e a sequência de mensagens. Depois do clique, aceita somente uma nova resposta associada à pergunta e aguarda três leituras completas idênticas. O texto vem do DOM e independe da área de transferência.

A implementação fica em `src/ui.ts`, `src/dom.ts`, `src/groups.ts`, `src/sources.ts` e `src/core.ts`. O host que integra o pacote pode combinar `inspect` com a pergunta da reserva para o diagnóstico `inspect-turn`.

## Compatibilidade com cartões de mensagem (DevTools)

A camada DOM utiliza uma raiz por turno (wrapper legado ou cartão/inner-content Material) e prioriza o corpo `data-testid="chat-message-text"` observado na interface. Na homologação do projeto de origem foram observados os cartões `.from-user-message-card-content` e `.to-user-message-card-content`, com um corpo por turno. `chat_layout` informa contagens por seletor, corpos sem classificação (com hints limitados de tags/classes ancestrais, sem conteúdo) e turnos ambíguos; `chat_layout_known` impede tratar esses casos como chat vazio. Em `inspect-turn`, a ausência de mensagens é observada por até 12 s antes de retornar; não prova que a pergunta não chegou ao servidor nem que o histórico foi apagado. O corpo final exclui `thinking-chain-view`, inclusive seus controles, código e citações. O texto de `pre > code` preserva as quebras e a indentação do Mermaid. O controle de copiar deve pertencer à resposta, não ao bloco de código ou pensamentos. A correlação integral, a autorização, o envio único, a reserva e a política de histórico não mudam. `previous_answer` e `inspected_turn` incluem contagem de Mermaid; nenhum resultado anterior é adotado automaticamente.

Na resposta, o adaptador separa marcadores numéricos do texto adjacente, por exemplo `TEST-123 [2]`, e preserva o rótulo acessível da citação. O botão de mostrar mais citações não conta como referência. Esses marcadores podem se repetir e não comprovam a identidade de cada fonte.

O teste `npm run test:dom` cobre cartões, correlação, seleção, resposta final, recuperação assistida e diagramas com páginas sintéticas. Uma mudança de layout que impeça a identificação dos turnos deve bloquear a consulta.
