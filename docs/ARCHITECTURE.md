# Arquitetura do PinePeak

O PinePeak é um mundo contínuo. Pistas, teleféricos, regiões de largada e
chegada, spawns e obstáculos compartilham uma única definição de montanha.
Uma corrida não troca de cena: o jogador desce, cruza a chegada, segue até o
teleférico e volta ao topo.

## Fluxo de dados

```text
Teclado/gamepad → InputManager → InputSnapshot
                                ↓
                    Simulation (60 ticks/s) ↔ PhysicsWorld/Rapier
                                ↓
                    SimulationState anterior + atual
                                ↓
                    Renderer (interpolação) → Three.js
```

`src/main.ts` cria `GameApp`. O app seleciona o modo, monta o
`pinepeakBundle`, inicializa física e renderização e executa o loop.
`SimulationClock` limita o delta de cada frame, executa até cinco passos
fixos e expõe `alpha` para interpolação visual. Eventos de botão são
enfileirados até o próximo tick; valores contínuos valem para todos os ticks
do frame. A simulação guarda o estado autoritativo. Three.js desenha esse
estado e não decide regras de gameplay.

## Onde mudar cada parte

| Caminho                                                | Responsabilidade                                                             |
| ------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `src/app/GameApp.ts`                                   | Composição, carregamento e loop principal                                    |
| `src/app/pinepeakBake.ts` e `pinepeakBake.worker.ts`   | Geração antecipada do terreno e do cenário; fallback na thread principal     |
| `src/app/pinepeakBundle.ts`                            | Definição, collider, visual e conteúdo de jogo do PinePeak                   |
| `src/simulation/mountain/pinepeak/pinepeakLayout.ts`   | Traçados, âncoras, metas de medalha e teleféricos                            |
| `src/simulation/mountain/pinepeak/pinepeakTerrain.ts`  | Altura, groom e perfis das pistas                                            |
| `src/simulation/mountain/pinepeak/pinepeakFeatures.ts` | Saltos, boxes, flocos e redes                                                |
| `src/simulation/`                                      | Estado, física do snowboard, lifts, corridas, truques e pontuação            |
| `src/simulation/game/`                                 | Camada de férias, pura: perfil salvo, caderno, aulas, relógio, clima, evento |
| `src/physics/RapierPhysicsAdapter.ts`                  | Único adaptador que conhece Rapier                                           |
| `src/render/mountain/pinepeak/`                        | Terreno, floresta, vila, lifts e mobiliário visuais                          |
| `src/render/mountain/pinepeak/pinepeakCrowd.ts`        | Outros riders e o povo da vila (só apresentação; ver abaixo)                 |
| `src/render/Renderer.ts`                               | Cena, câmera, personagem e efeitos                                           |
| `src/render/weatherLook.ts` e `snowSurface.ts`         | Como um momento do clima aparece: ar, névoa e o estado da neve no chão       |
| `src/audio/`                                           | Mix procedural de prancha, vento, impacto e ambiente                         |
| `src/input/`                                           | Dispositivos convertidos em `InputSnapshot`                                  |
| `src/ui/`                                              | Menu, HUD, resultado e mapa                                                  |
| `src/assets/`                                          | Manifest, cache e fallback dos modelos                                       |

O terreno visual e o collider nascem da mesma grade assada. Obstáculos
sólidos são gerados junto com o cenário. `GameController` e `GameSession`
tratam medalhas, score, combos, recordes e flocos; `RunSystem` e `LiftSystem`
tratam as transições da simulação.

## Contratos para mudanças

- `SimulationState` e `InputSnapshot` são dados serializáveis. Regras de
  gameplay usam ticks e `Rng(seed)`, sem relógio de parede ou `Math.random()`.
- A simulação depende da interface `PhysicsWorld`, não de DOM ou Three.js.
- O render recebe estados anterior e atual e interpola com `alpha`; ele não
  altera posição, velocidade, score ou condição autoritativos.
- Modelos GLB complementam o mundo procedural. A perda de um modelo não
  impede a montagem da montanha; detalhes do carregamento estão em
  [desenvolvimento e assets](DEVELOPMENT.md).

## Os outros riders

A montanha é povoada por figuras que nunca entram na simulação: não colidem,
não pontuam e não mudam o estado autoritativo. A lógica é pura e testada; os módulos
`crowd*.ts` só posam os clones do rider a partir dela.

| Caminho (em `src/render/mountain/pinepeak/`) | Responsabilidade                                                                                 |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `pinepeakNodes.ts`                           | Quem fica onde: rotas pelas pistas, labirinto da fila, saída do topo, gente parada e caminhantes |
| `pinepeakLiftTraffic.ts`                     | Descida da pista, níveis de habilidade, quedas, manobras, radar do jogador, fila e embarque      |
| `pinepeakLiftDepartures.ts`                  | Desembarque no topo: rampa, parada para prender o pé, saída até a pista                          |
| `crowdIdle.ts`, `crowdTrack.ts`              | O que cada pessoa parada faz e para onde olha; caminhos no chão                                  |
| `pinepeakCrowd.ts`                           | Monta a multidão a partir dos módulos abaixo                                                     |
| `crowdFigure.ts`, `crowdBoards.ts`           | Um clone do rider com seus clipes; as pranchas instanciadas                                      |
| `crowdRiders.ts`, `crowdChairs.ts`           | Pose dos riders; quem senta em qual cadeira e os passageiros instanciados                        |
| `crowdWalkers.ts`                            | Gente parada e caminhantes                                                                       |

Um rider é uma distância ao longo de uma rota. Ele desce a pista dentro do
corredor livre (que estreita ao lado de saltos, boxes e cercas), desliza até a
base, patina pelo labirinto da estação, embarca e sobe sentado na cadeira; no
topo sai pela rampa e volta para a pista. Rotas novas precisam passar em
`tests/pinepeakCrowd.test.ts`, que confere cada metro contra o collider real.
