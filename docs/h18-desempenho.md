# H18 · Desempenho da consulta

O cenário mede o custo do adaptador sem depender da velocidade de geração do NotebookLM. O mesmo código de produção executa pela CLI e pelo MCP stdio. O teste substitui a abertura do perfil por um Chrome descartável, bloqueia a rede e usa uma página local. Não exige login, não usa um notebook da conta e não consome cota.

## Como medir

No diretório do projeto com as dependências opcionais e o Chrome instalados, execute os comandos abaixo separadamente. Evite outras compilações durante a medição.

```powershell
npm run build
node --test test/performance.test.ts test/preparation.smoke.mjs
node test/performance.mjs 3 0 fresh-default 250 550 430
node test/performance.mjs 3 0 fresh-default
node test/performance.mjs 3 0 all
node test/performance.mjs 1 61000 continue
node test/performance-citations.mjs
```

`npm run test:h18` compila e executa a matriz rápida de referência com três repetições e resposta imediata. O primeiro argumento de `test/performance.mjs` é o número de repetições por combinação (1 a 30), o segundo é a espera simulada em milissegundos (0 a 65000) e o terceiro escolhe o fluxo.

O quarto argumento opcional simula a demora até o campo de pergunta ficar visível em cada visita (0 a 3000 ms, padrão 0). Para comparar versões, use o mesmo teste e as mesmas páginas locais. Alterne a ordem entre rodadas. Registre os tempos individuais e as medianas. A latência sintética não estima a latência do serviço real.

| Fluxo | Condição |
|---|---|
| `fresh-default` | Há uma conversa anterior. A biblioteca exclui e confirma a limpeza, recarrega e mantém o tamanho de resposta. |
| `fresh` | Repete esse fluxo com mudança para Mais longa e verificação após a recarga. |
| `continue` | Mantém o turno anterior e o tamanho atual. |
| `all` | Executa `continue` e `fresh` com mudança de tamanho em ambas as portas. |

Cada amostra cria um novo processo, um Chrome e um diretório temporário. O tempo do MCP inclui conexão stdio, descoberta das ferramentas e encerramento do cliente. Um cliente já conectado tem outro custo. A página contém uma fonte selecionada e começa com Web e Google Drive ligados. Antes de contar a amostra, o cenário exige os dois apps desligados no envio, uma única pergunta intacta, tamanho e histórico corretos, uma cópia da resposta e zero requisições de página. O script de citações mede à parte 0, 1, 3 e 6 prévias distintas com dois marcadores por número. Exige o trecho de cada prévia e não clica nos marcadores.

## Como interpretar

Cada linha é um objeto JSON com tempos em milissegundos. Use a mediana e os extremos por porta e fluxo. Compare as mesmas condições em cada versão. Três amostras por combinação ajudam a detectar diferenças grandes. Para estimar percentis, colete mais rodadas em ambiente controlado.

- `elapsed` mede a execução externa, inclusive criação do processo, abertura e fechamento do navegador, transporte e validações do cliente de teste. Exclui build, preflight do laboratório e revisão manual.
- `simulatedMs` vai do clique até a montagem da resposta no DOM sintético. `overheadMs` é `elapsed - simulatedMs`. Essa subtração só é possível no simulador.
- `prepareMs` vai da montagem do primeiro formulário até o envio. `captureMs` vai da resposta montada até o clique em Copiar. Exclui o processamento posterior.
- `launchMs` e `activeMs` medem a inicialização e o período com a página aberta no teste. `residualMs` inclui transporte, início dos processos e encerramento. Essas medidas se sobrepõem às anteriores.
- As respostas sintéticas são curtas e sem citações na matriz principal. O tempo real também depende da rede, carregamento e recarga da página, extensão do histórico, tamanho do texto e prévias das citações.

## Tempos da biblioteca

As consultas bem-sucedidas expõem `browser_capture.timing_ms` na CLI, na API e no MCP. O objeto só contém durações arredondadas, sem perguntas, respostas, identificadores ou dados do perfil. O cliente continua responsável por medir a latência externa a partir do início da chamada.

| Campo | Trecho medido |
|---|---|
| `open_browser` | Abertura do contexto e da página, incluindo a trava do perfil |
| `prepare` | Navegação, histórico, preferências, fontes, apps e preenchimento |
| `submit` | Últimas conferências e clique de envio |
| `wait_for_answer` | Do fim do clique até a primeira leitura da versão completa que permaneceu estável. Inclui serviço, rede, renderização e detecção pela interface |
| `stabilize` | Da primeira à terceira leitura idêntica da resposta final |
| `capture` | Cópia, validação, citações e tratamento do Markdown |
| `total` | De `prepare` a `capture`, inclusive |
| `restore_sources` | Restauração do plano de fontes quando aplicável |
| `close_browser` | Encerramento do contexto e liberação do perfil |
| `query_total` | Da abertura até o fechamento, inclusive. Exclui o transporte e o início do processo |

A soma das cinco etapas internas aproxima `total`. A soma de `open_browser`, `total`, `restore_sources` e `close_browser` aproxima `query_total`. Há pequenas diferenças de arredondamento e coordenação. A interface não fornece a duração isolada do modelo.

## Abertura e recarga

Em cada visita a biblioteca confere o destino quando o Chrome aceita o documento. Após `DOMContentLoaded`, só inicia a sondagem de 25 ms se o campo ainda estiver invisível. Antes de ler a conversa, confirma novamente o destino e a presença de um único campo visível. Um histórico vazio ou com quantidades diferentes de perguntas e respostas pode estar carregando. Nesse caso, uma alteração na contagem antecipa a próxima leitura e reinicia a janela completa de estabilidade. A recarga após a exclusão automática precisa trazer outro documento. Uma mudança de destino, conversa antiga, rascunho ou fonte desmarcada interrompe o fluxo antes do envio.

A R11 verifica em uma única leitura se há exatamente um campo conectado, visível e com área positiva. Se o campo ainda estiver carregando, a biblioteca espera e resolve o seletor novamente. Cada amostra do histórico confere a unicidade do campo e lê o estado do rascunho junto com os turnos. A presença de outro campo, mesmo oculto, interrompe a preparação.

O objeto `browser_capture.navigation_ms` registra `open` e, se houver recarga após exclusão automática, `reload`. Cada visita contém quatro valores em milissegundos.

| Campo | Intervalo |
|---|---|
| `commit` | Do início da navegação até a confirmação do documento pelo navegador |
| `dom` | Do fim do intervalo anterior até a observação de `DOMContentLoaded` |
| `composer` | Tempo restante até confirmar o campo de pergunta e o destino |
| `total` | Soma dos três intervalos acima |

Desde a R10, `composer` inclui toda a busca do campo após o evento do documento. Na R9, parte dessa busca coincidia com o carregamento. Compare as visitas completas em `prepare_ms.navigate` e `prepare_ms.reload`. Esses tempos incluem a coordenação local do navegador e do Playwright, além do carregamento remoto.

Para simular a interface, o quinto argumento de `test/performance.mjs` atrasa a conclusão do documento e o sexto atrasa o histórico inicial a partir dessa conclusão. Ambos aceitam 0 a 1500 ms e têm padrão zero. O atraso de histórico é exclusivo dos cenários `fresh`. O exemplo com `250 550 430` disponibiliza o campo após 250 ms, sinaliza o documento em 550 ms e monta o histórico 430 ms depois. A página usa HTML local com rede bloqueada. O transporte MCP usa a descoberta do SDK e uma única chamada por amostra.

## Preparação

A resposta inclui `browser_capture.prepare_ms`. O teste calcula `preparationGapMs` subtraindo a soma das etapas de `timing_ms.prepare`. O cronômetro externo inclui a chamada, a retomada assíncrona e as últimas validações. Uma pausa do processo pode aumentar esse intervalo. O cenário verifica a presença de cada etapa e rejeita somas maiores que o total externo. Os valores medem tempo decorrido sem dupla contagem. As etapas condicionais podem estar ausentes ou durar zero milissegundos.

| Campo | Trecho medido |
|---|---|
| `navigate` | Abertura do endereço até o campo de pergunta visível e único no notebook esperado |
| `baseline` | Observação do histórico inicial, incluindo a sondagem antecipada dos apps e das fontes quando possível |
| `preferences` | Validações restantes e ajuste opcional do tamanho |
| `clear_history` | Guardas, menu, exclusão nativa e detecção da conversa vazia |
| `wait_empty` | Estabilidade antes de recarregar |
| `reload` | Reabertura até o campo visível ou conclusão da troca de conversa |
| `verify_empty` | Confirmação do histórico após recarga, incluindo leituras antecipadas das fontes, ou conferência final da rota usada |
| `verify_length` | Verificação do tamanho após a troca, quando solicitado |
| `sources`, `apps`, `fill` | Conferência final das fontes e do campo, configuração dos apps e preenchimento com verificação |

No `fresh` automático sem mudança de tamanho, a segunda observação coerente permite aproveitar a espera pela terceira. A sondagem abre e fecha o menu de apps sem mexer nos interruptores. A leitura das fontes ocorre em paralelo. A biblioteca aguarda ambas e volta a conferir as fontes, o conteúdo dos turnos, o destino e o rascunho antes da exclusão. Após a recarga, somente a leitura de fontes é antecipada. Um erro interrompe o fluxo sem repetição automática.

O objeto `browser_capture.history_samples` detalha os intervalos já incluídos em `baseline`, `wait_empty` e `verify_empty` quando existem. Para cada intervalo, `samples` conta leituras do histórico, `read_ms` soma o custo dessas leituras, `probe_ms` mede a sondagem durante a janela e `total_ms` inclui também as esperas. Somar esses valores ao tempo da preparação duplicaria custos. O navegador lê o estado do rascunho e a estrutura da conversa na mesma operação, sem devolver o texto do rascunho.

A R11 descarta botões internos da resposta antes de medir a visibilidade do controle de cópia. Para fechar cada prévia, move o ponteiro até um ponto livre do campo e confere se está sobre ele e se a prévia desapareceu. Nenhum clique é enviado ao marcador.

Nas citações, a primeira leitura começa assim que o ponteiro chega ao marcador. Enquanto a prévia não estiver pronta, a biblioteca aguarda 16 ms entre tentativas. A validação exige duas leituras iguais separadas por uma espera de 90 ms, com título de fonte único e o marcador correto sob o ponteiro.

## Proteções de regressão

Uma mudança no campo de pergunta durante a geração antecipa a próxima observação. Uma espera de até um segundo mantém o acompanhamento se esse sinal não vier. Somente a correlação com a pergunta, a conclusão visível e três leituras idênticas permitem copiar. Mudanças reiniciam a contagem. Mantêm-se duas leituras coerentes das fontes e a janela de dois segundos para o histórico antes de excluir e após recarregar. A redução do intervalo de amostragem pode afetar páginas com alterações tardias. Use a homologação autenticada para observar esse risco em uma versão nova.

O modo padrão continua sendo `fresh`. Use `continue` quando a intenção for manter a conversa. Não altere a política de histórico para atingir uma meta de tempo.
