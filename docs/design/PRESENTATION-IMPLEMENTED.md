# PinePeak — apresentação implementada

2026-10-01.

## Direção final

Menus low poly, com placas facetadas azul-ardósia, recortes angulares, seleção em branco-gelo, ações em laranja e título SNOWDOWN. Fundo capturado do próprio renderer: nenhuma imagem gerada foi integrada. O pedido posterior de câmera lenta dentro do cenário permanece como evolução futura, sem antecipar toda a geração da montanha para abrir o menu.

## Entrega

- Entrada → preparação Assistido/Pro e Regular/Goofy → estágios reais de carregamento. Escolhas persistidas e mensagem de recuperação de falha.
- Pausa congela a simulação, limpa teclado e smoothing, preserva sessão e exige soltura do gamepad antes de voltar ao gameplay.
- Configurações persistem volumes independentes, escala HUD, minimapa, movimento e qualidade. Qualidade completa é aplicada na próxima entrada na montanha.
- Teclado com foco protegido e gamepad com D-pad/stick, A/B/Menu e ajuste de sliders.
- HUD contextual para exploração, corrida, lift, caminhada e queda; alvo atual de medalha, ícones SVG, multiplicador com animação pontual e notificações limitadas/priorizadas.
- Ajuda progressiva na primeira descida, condicionada ao input e sem competir com prompt contextual.
- Mapa pausa o jogo, permite selecionar pista, mostra alvos, recorde, lift mais próximo por distância da largada e marca a largada. Essa proximidade não é uma garantia de rota navegável.
- Resultado rápido durante gameplay; relatório completo da última descida consultável na pausa. Medalha, recorde e pontuação com entradas escalonadas.
- Sons de foco, confirmação, voltar, início, pickup, trick, medalha, recorde e falha no mesmo AudioContext. Limites de vozes/cooldowns e prioridades por evento.
- Texturas originais de neve compacta, powder e gelo, com crossfade por superfície e playback por velocidade; três impactos alternados. Assets procedurais reproduzíveis pelo script, sem gravações de campo. Ausência de assets mantém o áudio procedural existente.
- Áudio deixa de depender do toggle de vento de debug; suspende em aba oculta e retoma mediante gesto do jogador.

## Validação

- Suíte completa: 93 arquivos / 580 testes passaram. Após as alterações finais de apresentação, 49 testes direcionados de preferências, teclado/input, modelo HUD e mix passaram.
- TypeScript, ESLint e build de produção passaram. O build continua reportando um chunk grande de aproximadamente 4 MB minificado; divisão de engine/WASM é uma otimização separada.
- Detector mecânico de UI: nenhuma ocorrência na rodada realizada.
- Inspeção visual: menu, preparação, configurações, pausa, mapa, HUD e resultado; desktop e layout estreito de 390 px. Não há suporte touch novo.
- Navegador: tick invariável durante pausa e mapa; ticks voltam a avançar após fechar; preferências persistem; seleção de pista gera detalhes e marcador.
- Resultado testado com um CompletedRun sintético explicitamente identificado como QA, incluindo medalha/recorde e consulta posterior; ticks permanecem congelados no relatório.
- Gamepad simulado: B fecha relatório, Menu abre pausa, D-pad foca mapa e A abre mapa. Hardware físico não foi testado.
- Não houve avaliação de escuta humana do mix nem benchmark comparável em GPU móvel. Esses limites impedem declarar qualidade sonora final ou desempenho em todos os dispositivos.

## Evoluções opcionais

Câmera de menu dentro do cenário, gravações reais de foley, ambiente espacial mais detalhado e música adaptativa. A versão atual entrega o fluxo e a identidade visual; não adiciona multiplayer, loja ou progressão nova.
