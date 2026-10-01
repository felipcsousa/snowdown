# PinePeak: colisões e contato com vegetação

## Cobertura revisada

| Objetos                                                                     | Comportamento                                                                                                |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Troncos, rochas grandes, prédios, torres e estações                         | Colisões existentes preservadas                                                                              |
| Racks, snowcats, mastros, móveis de café, bancos, igloo, bonecos e fogueira | Colisões existentes preservadas                                                                              |
| Rampas, jibs e redes de proteção                                            | Geometria física existente preservada                                                                        |
| Placas, painéis de largada, barreiras e marcadores                          | Novos obstáculos derivados do plano de posicionamento                                                        |
| Portões de largada e arco de chegada                                        | Estrutura sólida, com passagem central aberta; varetas de cronometragem flexíveis                            |
| Postes de borda de pista                                                    | Novas colisões na mesma posição dos postes visuais                                                           |
| Pinheiros pequenos e pedras junto à pista                                   | Posicionamento determinístico compartilhado com a física; troncos sólidos e copas flexíveis                  |
| Cabines de cronometragem                                                    | Novo modelo de madeira com paredes sólidas, telhado inclinado nevado, molduras e janela                      |
| Trenós de resgate dos três topos                                            | Novo modelo com cintas, colchão, patins e alças; a geometria inclinada segue o terreno na imagem e na física |
| Copas dos pinheiros da floresta                                             | Contato suave, com movimento amortecido e farfalhar; sem impulso físico nem queda                            |
| Bandeiras, fitas de bambu e bancos de neve decorativos                      | Flexíveis ou parte da decoração; continuam sem parede física                                                 |
| Animais, pessoas decorativas, partículas e pickups                          | Continuam sem obstáculo físico                                                                               |

## Contato com os galhos

Busca espacial por células de 16 m, testando o segmento percorrido entre quadros. Ignora tronco, altura acima da copa, personagem caído, transporte e saltos de posição maiores que 12 m. Velocidade mínima de 0,5 m/s e intervalo de 0,9 s por árvore evitam repetição parada. O material instanciado recebe até oito contatos recentes e amortece a oscilação dos galhos. O áudio usa duas rajadas filtradas de ruído, respeitando a ativação de áudio do jogo.

A reação animada cobre os pinheiros da floresta e os pinheiros pequenos junto às pistas. Ambos usam o mesmo material de contato; pedras e neve não recebem eventos de galhos.

## Verificação

Build TypeScript/Vite, lint, suíte Vitest completa e partida no navegador. Testes novos cobrem contato em velocidade alta, repetição, tronco, altura, transporte, teleportes e passagem pelos portões. Consulta real ao Rapier confirma parede de cabine e postes sólidos com a abertura central livre. Captura visual do Summit Line confirmou a nova cabine e os demais assets da largada; não houve erro de shader no navegador.
