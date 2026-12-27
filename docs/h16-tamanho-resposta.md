# H16 · Tamanho da resposta

## Teste automatizado offline

Na raiz da R4 com Chrome e as dependências opcionais instaladas, execute `npm run test:h16`. O comando compila a biblioteca e inicia a CLI e o servidor MCP por stdio em processos isolados. O Chrome usa uma página local sem rede, conta ou perfil pessoal. O carregador do teste fica em `test/fixtures/length-browser.mjs` e não integra o pacote de produção.

O teste exercita o menu **Configurar as conversas** e reproduz os dois grupos com a palavra **Padrão**. O primeiro grupo está em **Personalizado**. Só o segundo grupo, identificado por `styleGuideButtonSelected`, pode mudar. O cenário usa uma pergunta fixa para conferir que o adaptador não injeta instruções de tamanho no texto.

| Opção | CLI | MCP |
| --- | --- | --- |
| Padrão | Mais longa → Padrão em fresh | Mais curta → Padrão em continue |
| Mais longa | Mais curta → Mais longa em continue | Padrão → Mais longa em fresh |
| Mais curta | Padrão → Mais curta em fresh | Mais longa → Mais curta em continue |

O teste também cobre preferência já selecionada e omissão nos dois modos de histórico. Verifica um único envio local, o tamanho no clique, a leitura de volta, a captura da resposta e a preservação da pergunta. A limpeza de `fresh` acontece somente na página sintética. A verificação posterior ao recarregamento precisa confirmar a seleção sem salvar de novo.

O teste bloqueia o envio em seis falhas simuladas. A configuração não persiste, o grupo desaparece, uma opção se repete, há duas opções marcadas, o botão Salvar está desabilitado ou a seleção é perdida no recarregamento. Nos cinco primeiros casos o histórico deve permanecer intacto. No último, o resultado deve informar a limpeza já ocorrida.

## Roteiro opcional para homologação autenticada

Este roteiro exige autorização específica para alterar a preferência e consumir cota. Cada chamada de `fresh` pela CLI ou pelo MCP pode excluir o histórico. Use apenas notebooks descartáveis. Registre o tamanho original, a meta ou estilo, as fontes selecionadas e o histórico inicial dos dois notebooks.

1. Prepare uma rodada por célula da tabela. Registre o estado inicial real. Se faltar autorização para alterar o estado inicial, marque a transição como não verificada.
2. Faça o preflight do laboratório antes de cada rodada. Registre o início no diário, use o perfil dedicado e um único envio por combinação de porta e opção.
3. Use a pergunta “Explique a sequência de validação do pedido.” nos dois notebooks. Não inclua pistas sobre extensão na pergunta.
4. Confira em **Configurar as conversas** qual botão de tamanho está marcado. Compare com `browser_capture.response_length`, confira a meta, o estilo, as fontes, a pergunta visível e a resposta capturada. Registre também o efeito esperado de `fresh` ou `continue`.
5. Em caso de resultado incerto, interrompa a rodada e confira a interface sem reenviar. Ao encerrar, restaure a preferência original quando autorizado e registre a verificação.

O critério de aprovação é a opção visível correta antes do envio e após reabrir, sem alteração indevida dos demais controles. Registre eventuais diferenças de extensão como observações. Uma resposta maior ou menor, por si só, não comprova qual opção estava selecionada.
