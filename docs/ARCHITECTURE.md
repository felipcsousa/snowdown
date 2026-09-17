# Arquitetura

Visão geral das fronteiras do Snowdown e das regras que mantêm o projeto saudável
conforme ele cresce.

## Fluxo de dados (uma direção)

```
Input (teclado/gamepad)
  ↓
Input Mapping (InputManager → InputSnapshot serializável)
  ↓
Snowboard Controller / Systems (intenção → forças/velocidades)
  ↓
Game Simulation (Simulation, estado autoritativo, tick fixo)
  ↓
Physics Adapter (port PhysicsWorld) → Rapier (gravidade, colisão, integração)
  ↓
Game State (SimulationState prev/curr, serializável)
  ↓
Renderer Adapter (interpolação por alpha)
  ↓
Three.js (apenas visualização)
```

## Regras invioláveis

1. **Three.js não é fonte da verdade para gameplay.** Objetos Three.js não
   armazenam score, regras, velocidade autoritativa, checkpoints ou progressão.
   Eles apenas desenham o estado interpolado da simulação.
2. **A simulação não depende de DOM nem de Three.js.** `src/simulation/**` só
   conhece tipos puros e a port `PhysicsWorld`. Isso permite testes headless,
   replay e multiplayer futuro.
3. **Timestep fixo.** Gameplay roda a `SIMULATION_HZ = 60` (`dt = 1/60`),
   independente do FPS de render. O render interpola entre `previousState` e
   `state` usando `alpha = accumulator / fixedDt`.
4. **Inputs e estado são serializáveis.** `InputSnapshot` e `SimulationState`
   são dados puros (JSON-safe). Random sempre via `Rng(seed)` — nunca
   `Math.random()`. Timestamps de gameplay são ticks, não relógio de parede.
5. **Composição sobre herança/monólitos.** Sistemas pequenos
   (`PlayerMovementSystem`), sem ECS completo até haver benefício claro.
6. **Evitar abstração especulativa.** Interfaces pequenas e reais:
   `InputSnapshot`, `SimulationState`, `PlayerState`, `BoardState`, `RunState`,
   `PhysicsWorld`, (futuro) `RendererAdapter`.
7. **A montanha é dado, não geometria (P7).** Pistes/lifts/regiões/spawns
   vivem em `MountainDefinition` (dados puros) sobre UM mundo/UM terreno;
   `loadLevel`/`switchScene` por pista não existe. A malha do terreno nunca
   carrega regras — ver `MOUNTAIN_SYSTEM.md` e o contrato
   `MOUNTAIN_BLENDER_CONTRACT.md`. Os sistemas (`PisteTrackingSystem`,
   `RunSystem`, `LiftSystem`, `MountainSession`) consomem só a definition —
   trocar a graybox por outra montanha não os toca (swap test).

## Mapa de módulos

| Caminho                               | Responsabilidade                                                                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `src/app/GameApp.ts`                  | Composição e main loop (accumulator, steps, alpha, UI). Sem regras de gameplay.                                                |
| `src/app/{mountainBundle,dreamBundle,grayboxBundle}.ts` | A montanha atrás de UMA interface: builders por flavor donos da montagem (terreno, dressing, colliders, fog). |
| `src/simulation/Simulation.ts`        | Estado autoritativo; `step()` avança um tick fixo.                                                                             |
| `src/simulation/SimulationClock.ts`   | Accumulator de timestep fixo + proteção contra spiral of death.                                                                |
| `src/simulation/state/*`              | Tipos puros serializáveis (`SimulationState`, `PlayerState`, `BoardState`, `RunState`, `TransportState`, `InputSnapshot`, `Vec3`, interpolação). |
| `src/simulation/systems/*`            | Sistemas de gameplay (locomoção, setup do mundo).                                                                              |
| `src/simulation/mountain/*`           | Camada de dados da montanha (`MountainDefinition`, `TerrainGrid`, `PisteTrackingSystem`, `LiftPath`, `LiftSystem`, graybox).    |
| `src/simulation/runs/*`               | Máquina de estados de run + stats + rota (`RunSystem`, `RunStats`, `RunRoute`).                                                |
| `src/simulation/session/*`            | `MountainSession`: acumulação entre runs (app-side).                                                                           |
| `src/simulation/Rng.ts`               | PRNG determinístico (mulberry32) com seed.                                                                                     |
| `src/simulation/config.ts`            | Constantes de simulação (Hz, limites, tuning).                                                                                 |
| `src/physics/PhysicsWorld.ts`         | Port da engine de física (interface, incl. `createTerrainCollider`).                                                           |
| `src/physics/RapierPhysicsAdapter.ts` | Único arquivo que conhece Rapier (terreno = trimesh do grid).                                                                  |
| `src/input/*`                         | Dispositivos → `InputSnapshot`. Bordas de eventos (edges) calculadas na amostragem.                                            |
| `src/render/*`                        | Three.js: cena, luzes, avatar, terreno, lift, placas, câmera chase, interpolação visual.                                       |
| `src/ui/*`                            | Views dumb (Hud, ModeMenu, ResultOverlay) + `hudViewModel` (mapping puro — a interface é a test surface).                     |
| `src/diagnostics/*`                   | FPS/frame times, overlay de debug (F3), debug view da montanha (F2).                                                           |
| `src/assets/*`                        | Manifest + carregador (GLB/texturas).                                                                                          |

## Main loop (GameApp)

```ts
const frameDeltaSec = clamp((now - lastNow) / 1000, 0, MAX_FRAME_DELTA);
this.clock.accumulate(frameDeltaSec); // clampa delta e acumulador
while (this.clock.hasPendingSteps()) {
  // 0..MAX_SUBSTEPS passos
  this.simulation.step(); // um tick fixo (1/60 s)
  this.clock.consumeStep();
}
const alpha = this.clock.alpha; // [0,1)
this.renderer.render(sim.previousState, sim.state, alpha, frameDeltaSec);
```

Proteção contra spiral of death (`SimulationClock`):

- `frameDelta` clampado em `MAX_FRAME_DELTA = 0.25 s`;
- acumulador teto de `MAX_SUBSTEPS * fixedDt = 5/60 s`;
- sob sobrecarga sustentada, a simulação desacelera (no máximo 5 ticks/frame)
  em vez de explodir o número de passos.

## Eventos discretos x valores contínuos (P12.1)

Um quadro renderizado executa **0..MAX_SUBSTEPS ticks** com o MESMO
`InputSnapshot` (aplicado uma vez por quadro, antes do loop de ticks). O
contrato de consumo difere por natureza do campo:

- **Valores contínuos** (eixos, pressões, brake, tuck): valem para todos os
  ticks alimentados pelo snapshot. A suavização (EMA no `InputManager`) e os
  modos Simple/Pro não mudam.
- **Eventos discretos** (`jumpPressed`, `skatePressed`, `interactPressed`,
  `liftSpeedPressed`, `liftSkipPressed` — toda edge leva o sufixo
  `Pressed`, distinguindo-se dos estados HELD do `RawActions`):
  `Simulation.applyInput` os ENFILEIRA;
  o primeiro `step()` que rodar depois do press DRENA a fila. Um evento é
  entregue a exatamente UM tick — nunca duplicado em quadros multi-tick,
  nunca perdido em quadros com 0 ticks (permanece na fila até o próximo
  tick). Presses mantidos não geram repetição (a edge nasce na amostragem);
  soltar e pressionar de novo gera um novo evento.

As edges continuam calculadas **na amostragem** (stream serializável
autocontido); a fila existe apenas dentro da `Simulation`, entre
`applyInput` e o primeiro tick consumidor. Pop/skate mantêm seu buffer de
sim-time (`popBufferMs`/`skateBufferMs`): o evento arma o buffer uma vez e
a física o aplica no primeiro tick viável.

## Determinismo e multiplayer (preparação, ainda sem rede)

- Mesma seed + mesmo stream de `InputSnapshot` ⇒ mesmo estado final
  (testado com o stub de física em `tests/helpers/StubPhysicsWorld.ts`).
- Edges de botões (ex.: `jumpPressed`) são calculadas **na amostragem** do
  input, de modo que o stream serializado seja autocontido.
- Quando a rede entrar, o replay é: `seed + inputs[] → estados`.

## Interpolação visual

A simulação mantém dois estados pré-alocados (`prev`/`curr`) e copia campos
entre eles por tick (sem GC no caminho quente). O render lê ambos e aplica
`lerpVec3(prev, curr, alpha)` antes de posicionar meshes — a física nunca é
atrelada ao FPS.
