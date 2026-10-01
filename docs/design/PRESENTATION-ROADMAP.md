# PinePeak — mapa de evolução de menus, HUD e áudio

Data: 2026-10-01. Escopo: proposta de produção; nenhuma mudança de gameplay nesta etapa.
Evidência: leitura de ModeMenu, GameHud, ResultOverlay, TrailMapOverlay, Minimap, style.css, RideAudio, rideAudioMix e integração em GameApp. Sem inspeção visual ou escuta nesta rodada; julgamentos perceptuais precisam de validação no jogo.

## Objetivo e direção proposta

Um jogo de snowboard com apresentação de resort alpino premium e energia de esporte de ação. A montanha protagoniza; a interface parece equipamento esportivo e sinalização do resort. Branco neve, grafite e azul profundo; um acento quente para ação/recompensa. Cores oficiais de dificuldade continuam reservadas às pistas. Tipografia condensada para títulos e números, fonte de leitura para instruções, ícones vetoriais próprios para medalhas, flocos e comandos. Escolher e licenciar fontes antes de distribuir.

Percepção de qualidade vem da coordenação entre imagem, som, timing e resposta ao input. Mais efeitos ou mais painéis isoladamente não entregam esse resultado.

## Diagnóstico concreto

- ModeMenu: marca SNOWDOWN e subtítulo PINEPEAK; cenário de polígonos SVG; duas opções técnicas, stance e oito grupos de controles na primeira tela. A decisão de entrar no jogo concorre com configuração e instrução.
- GameHud: cartões com bordas arredondadas e blur para pista, pontuação e velocidade; medalhas e flocos com emoji; até quatro notificações sobrepostas. Boa separação entre modelo e DOM, útil para redesenhar sem alterar física.
- ResultOverlay: tempo, medalha, recorde, pontos e oito estatísticas; desaparece após nove segundos enquanto a descida continua. Precisa distinguir feedback rápido de relatório consultável.
- TrailMapOverlay e Minimap: dados reais de pistas, lifts e posição já existem. Podem sustentar navegação mais clara sem criar outro sistema de mundo.
- RideAudio: síntese procedural de superfícies, vento, tecido, ambiente, grind e impactos. Já há camadas de aterrissagem, ducking e compressor. Preservar essa lógica; avaliar textura com escuta antes de substituir sons.
- GameApp: áudio habilitado por controle de debug ligado a wind; R recarrega a página. Não foi encontrado menu de pausa/configurações destinado ao jogador nos arquivos examinados.

## Menus e jornada

| Superfície    | Proposta                                                                                               | Prioridade |
| ------------- | ------------------------------------------------------------------------------------------------------ | ---------- |
| Entrada       | Vista marcante do resort, marca coerente, ação principal Jogar, secundárias Configurações e Como jogar | P0         |
| Preparação    | Assistido/Pro e Regular/Goofy com preview do rider; lembrar escolha e explicar em uma frase            | P0         |
| Pausa         | Continuar, mapa, controles, configurações e voltar ao menu; preservar sessão                           | P0         |
| Configurações | Volume geral, efeitos, ambiente e UI; qualidade gráfica, escala HUD, movimento reduzido                | P0         |
| Carregamento  | Etapas reais: montar terreno, carregar assets e preparar pistas; transição contínua para gameplay      | P0         |
| Controles     | Dicas progressivas e comandos conforme teclado/gamepad; tutorial consultável                           | P1         |
| Mapa          | Seleção de pista com dificuldade, tempo/medalha e lift que dá acesso; legenda menos densa              | P1         |
| Resultado     | Medalha, tempo e recorde como protagonistas; detalhes e histórico consultáveis                         | P1         |

Menu inicial: começar com key art ou vista estática bem produzida; câmera 3D em movimento é evolução posterior, pois hoje a montanha é preparada depois da seleção. Não antecipar toda a geração só para obter um fundo bonito. Fundo carregado progressivamente com fallback visual.

Definir contrato de pausa antes da implementação: no modo local, pausar simulação e neutralizar inputs ao abrir pausa/mapa; retomar sem teclas presas ou salto de tempo. Resultado rápido não deve sequestrar controles. Relatório completo abre em estado explícito de pausa. Foco de teclado e navegação por gamepad devem ser tratados como parte do menu, com fechamento e retorno de foco previsíveis.

## HUD por estado

| Estado     | Informação persistente                                  | Feedback transitório                                      |
| ---------- | ------------------------------------------------------- | --------------------------------------------------------- |
| Exploração | Local compacto, velocidade discreta, mapa opcional      | Entrada em pista, lift próximo, primeira dica             |
| Corrida    | Pista e cronômetro; próximo alvo de medalha; velocidade | Início, alvo perdido, chegada                             |
| Trick/park | Pontuação e multiplicador ganham destaque               | Nome da manobra, validação ao aterrissar, combo encerrado |
| Lift       | Nome e progresso do percurso                            | Embarque, desembarque e ações disponíveis                 |
| Queda      | Informação mínima                                       | Estado de recuperação e comando aplicável                 |

Manter centro e área inferior central livres durante movimento. Objetivo: HUD persistente abaixo de 20% da tela desktop; medir em capturas, não presumir. Dois grupos principais de informação e mapa recolhível. Evitar que cada número precise de uma caixa.

- Velocidade: números tabulares, escala consistente e contraste sobre neve/sombra; animação discreta em mudanças de estado.
- Cronômetro: forte durante corrida; três alvos de medalha passam a um alvo atual, com demais metas consultáveis.
- Combo: separar manobra em execução de pontos confirmados. Crescimento pontual no aumento do multiplicador, sem pulso infinito.
- Notificações: prioridades e agrupamento; medalha/recorde vencem pickup. Uma celebração principal, uma mensagem secundária; agrupar flocos coletados em sequência.
- Prompts: glyph do dispositivo + verbo curto. Contextuais, nunca uma lista permanente de controles.
- Resultado: sequência curta de tempo → medalha → recorde/pontos, sincronizada com som. Cancelável; relatório completo fica acessível depois.
- Ícones: substituir emoji por conjunto SVG consistente. Informação nunca depende só da cor.

## Direção de áudio

Estratégia híbrida: síntese atual controla resposta à física; gravações adicionam matéria, variação e identidade. Não usar o mesmo sample de impacto em todo evento.

| Família      | Produção proposta                                                               | Relação com gameplay                                                      |
| ------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Interface    | Foco, confirmar, voltar, indisponível e abrir mapa; assinatura curta e discreta | Mesma linguagem sonora em todos os menus; limitar repetição de hover/foco |
| Prancha/neve | Loops de neve compacta, powder, gelo e skid com crossfade                       | Usar surfaceMix, pressão, velocidade e skid existentes                    |
| Aterrissagem | Impacto, neve, flexão da prancha e roupa; variantes leves/médias/fortes         | Intensidade proporcional ao evento; ducking atual preservado              |
| Pop/manobra  | Flexão, binding e roupa; confirmação curta depois de landing válido             | Som de recompensa só quando a manobra for confirmada                      |
| Queda        | Impacto e arrasto distintos de aterrissagem; recuperação discreta               | Comunicar falha sem volume punitivo                                       |
| Grind        | Entrada, loop e saída com variação por velocidade                               | Wobble altera tensão e raspagem                                           |
| Mundo        | Vento por altitude/exposição, lift mecânico e vozes distantes                   | Distância e contexto, com limites de vozes                                |
| Recompensa   | Pickup, combo, medalha e recorde com hierarquia clara                           | Evitar quatro stingers tocando simultaneamente                            |

Primeiro lote sugerido: 5 cues de UI, 3 loops de superfície, 3 variantes por família de landing, 3 pops, 3 pickups, grind entrada/loop/saída, medalha e recorde. Ajustar quantidade depois de testar repetição. Registrar origem e licença dos assets.

Mix: buses controláveis de ride/FX, ambiente e UI; música opcional em etapa posterior. Prioridades para impactos e recompensas, variação moderada de pitch/gain, limite por família e cooldown. Não aplicar reverb grande indiscriminadamente em montanha aberta. Distância espacial para objetos do mundo; UI sem posição 3D.

Ciclo do navegador: desbloquear áudio no gesto real de Jogar, tratar contexto suspenso, mutar/suspender em aba oculta conforme estado e retomar suavemente. Sem falha de gameplay caso assets ou áudio estejam indisponíveis. Carregar primeiro os cues necessários; restante por contexto. Verificar formatos nos navegadores suportados antes de fechar o pipeline.

## Plano de entrega

1. **Fundação visual e fluxo (P0)** — tokens de cor/tipo/spacing, ícones, marca coerente, menu inicial, pausa e configurações. Aceite: jogador entra, pausa, ajusta volume e retoma usando teclado e gamepad sem recarregar a página.
2. **HUD por estado (P0)** — reduzir caixas, estabelecer hierarquia, prompts por dispositivo e fila de notificações. Aceite: exploração, corrida, lift e queda têm prioridades distintas; nada cobre rider/rota em resoluções de teste.
3. **Som com textura (P0)** — pipeline de samples, volumes persistidos, UI e impactos primeiro; depois superfícies. Aceite: eventos distintos são reconhecíveis de ouvido, sem clipping ou spam; procedural continua respondendo à física.
4. **Momentos de recompensa (P1)** — início de corrida, tricks confirmados, combo, chegada, medalha e recorde coordenados. Aceite: imagem e áudio acompanham o mesmo evento uma única vez; feedback pode ser abreviado.
5. **Mapa e onboarding (P1)** — descoberta de pistas/lifts, dicas graduais, ajuda e resultado consultável. Aceite: primeira descida compreensível sem ler todos os controles na entrada.
6. **Ambientação final (P2)** — fundo animado do menu, ambiente espacial mais rico e eventual música adaptativa. Só depois de validar desempenho e clareza das entregas anteriores.

Primeiro corte recomendado: novo menu + pausa/configurações + HUD enxuto + cues de UI e aterrissagem. É uma fatia completa de experiência com alto impacto; evita começar por um catálogo enorme de assets.

## Arquitetura e verificação

- Manter GameHudModel e rideAudioMix como fronteiras; apresentação não define pontuação nem física.
- Extrair tema e estilos por superfície do CSS central; compartilhar componentes de botão, glyph e painel.
- Introduzir estado de apresentação/menu central para resolver prioridades entre pausa, mapa e resultado.
- Recompensas de HUD e áudio consomem o mesmo evento confirmado, com deduplicação. Não derivar recompensa lendo DOM/toasts.
- Separar preferências do jogador dos toggles de debug; persistir volume, qualidade, escala e movimento.
- Atualizar texto DOM quando mudar o valor exibido; animar principalmente transform/opacity. Medir custo de blur antes de multiplicá-lo.
- QA visual/sonoro em 1366×768, 1920×1080 e viewport estreita, neve clara e sombra, teclado e gamepad. Layout estreito não significa suporte touch; controles touch são escopo separado.
- Medir frame time antes/depois no mesmo percurso e qualidade; registrar download de áudio, memória decodificada e vozes simultâneas. Orçamentos finais dependem dos dispositivos-alvo.
- Testes de integração úteis: pausa/retomada e input, foco de menus, preferência persistida, deduplicação de recompensa e desbloqueio de áudio após gesto. Avaliação de som exige escuta real, além dos testes matemáticos já existentes.

## Fora do primeiro corte

Multiplayer, loja, inventário, cosméticos, photo mode, replays e progressão nova. Podem aumentar escopo sem resolver a apresentação atual. Não anunciar esses recursos nos menus enquanto não existirem.
