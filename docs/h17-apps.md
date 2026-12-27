# H17 · Web e Google Drive

O cenário verifica se uma consulta da R5 só permite as fontes externas solicitadas. A matriz cobre CLI e MCP stdio, ambos com a biblioteca compilada. O HTML sintético reproduz os controles enviados pelo operador. O Chrome local permanece offline, sem persistência de perfil, credenciais, acesso a serviços externos ou consumo de cota.

## Reprodução

No diretório da R5 com Chrome, Node e as dependências opcionais instaladas, execute `npm run test:h17`. Para repetir o H16 com os interruptores inicialmente ligados, execute `npm run test:h16`.

O teste usa o texto “Explique a sequência de validação do pedido.” e verifica a pergunta no momento do clique. O registro de cada caso inclui as mudanças nos interruptores e os dois valores observados no envio, na ordem Web e Google Drive.

| Pedido nas duas portas | Estado inicial | Estado no envio | Histórico | Verificação adicional |
| --- | --- | --- | --- | --- |
| Sem opções | Ambos ligados | Ambos desligados | fresh | A página recarregada volta com ambos ligados |
| Web | Somente Drive | Somente Web | continue | Ordem das linhas invertida |
| Google Drive | Somente Web | Somente Drive | fresh | Menu fecha após clicar e o tamanho escolhido é Mais longa |
| Web e Google Drive | Ambos desligados | Ambos ligados | continue | A conversa anterior é preservada |

A matriz soma oito casos. A CLI também começa com os dois desligados para detectar cliques desnecessários. No MCP, dois valores `false` explícitos precisam desligar os dois recursos.

## Oito falhas simuladas

O teste remove o botão de apps, coloca um botão falso em uma fonte, duplica a linha Web, remove a linha Google Drive, usa um valor de estado desconhecido, bloqueia um interruptor ativo, ignora um clique ou reativa a Web após preencher a pergunta. Cada caso deve encerrar a operação com `browser_external_sources`, `before_submit: true` e zero envios.

## Critérios de aprovação

- Cada caso positivo registra um envio local com a pergunta intacta, a preferência solicitada e o histórico esperado.
- Os interruptores não solicitados são desligados antes de ligar os solicitados. A automação não clica em **Conectar um app**.
- A leitura usa `.toolset-name` e `button[role="switch"]` dentro de cada `.toolset-row`. Os rótulos associados aos botões no HTML recebido estão vazios. Os IDs gerados e a posição da linha podem variar.
- Os testes rejeitam chamadas de rede e erros na página. Cada processo usa um diretório temporário distinto.
- O resultado cobre o comportamento do adaptador no HTML reproduzido. A rodada não avalia o serviço remoto, o uso efetivo das fontes pelo modelo nem a persistência na conta.
