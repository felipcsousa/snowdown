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

| Caminho                                                | Responsabilidade                                                         |
| ------------------------------------------------------ | ------------------------------------------------------------------------ |
| `src/app/GameApp.ts`                                   | Composição, carregamento e loop principal                                |
| `src/app/pinepeakBake.ts` e `pinepeakBake.worker.ts`   | Geração antecipada do terreno e do cenário; fallback na thread principal |
| `src/app/pinepeakBundle.ts`                            | Definição, collider, visual e conteúdo de jogo do PinePeak               |
| `src/simulation/mountain/pinepeak/pinepeakLayout.ts`   | Traçados, âncoras, metas de medalha e teleféricos                        |
| `src/simulation/mountain/pinepeak/pinepeakTerrain.ts`  | Altura, groom e perfis das pistas                                        |
| `src/simulation/mountain/pinepeak/pinepeakFeatures.ts` | Saltos, boxes, flocos e redes                                            |
| `src/simulation/`                                      | Estado, física do snowboard, lifts, corridas, truques e pontuação        |
| `src/physics/RapierPhysicsAdapter.ts`                  | Único adaptador que conhece Rapier                                       |
| `src/render/mountain/pinepeak/`                        | Terreno, floresta, vila, lifts e mobiliário visuais                      |
| `src/render/Renderer.ts`                               | Cena, câmera, personagem e efeitos                                       |
| `src/audio/`                                           | Mix procedural de prancha, vento, impacto e ambiente                     |
| `src/input/`                                           | Dispositivos convertidos em `InputSnapshot`                              |
| `src/ui/`                                              | Menu, HUD, resultado e mapa                                              |
| `src/assets/`                                          | Manifest, cache e fallback dos modelos                                   |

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
