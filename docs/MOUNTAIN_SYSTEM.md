# Mountain System (P7)

A montanha é **UM mundo, UM espaço, UM terreno**. Pistas, lifts e regiões são
informação semântica sobre esse mundo — nunca "levels". Não existe
`loadLevel("blue-run")`: o jogador se desloca pelo mesmo espaço o tempo todo.

## Camadas

```text
MountainDefinition (dados puros, TS)
        │  fonte da verdade de gameplay metadata
        ├── Simulation (PisteTrackingSystem, RunSystem, LiftSystem)
        ├── Renderer   (malha do terreno, lift, placas, debug view)
        └── Testes     (scripts data-driven, swap test)
TerrainGrid (heights + groomed assados)
        │  fonte da verdade da superfície
        ├── PhysicsWorld.createTerrainCollider  (trimesh no Rapier)
        └── buildTerrainMesh (vertex colors)
```

- `MountainDefinition` **não** vive em Three.js e nunca derivará de meshes.
- O terreno graybox é **descartável**; os sistemas consumidores **não**.
- Trocar `buildGrayboxMountain()` por `ElColoradoMountain` (GLB + JSONs) não
  pode exigir mudanças em Simulation/Controller/RunSystem/PisteTracking/
  LiftSystem/MountainSession — o swap test (`tests/mountainSwap.test.ts`)
  trava esse contrato.

## MountainDefinition

```ts
{
  id, name,
  spawnPoints: [{ id, position, yawDeg }],
  pistes: [{ id, name, difficulty: green|blue|red|black,
             centerline: Vec3[], width, startRegionId }],
  lifts: [{ id, name, type: 'chairlift', path: Vec3[],
            bottomStation, topStation, speedMetersPerSecond,
            boardingRegionId, exitSpawnId, seatDropM }],
  regions: [{ id, kind: run-start|run-finish|lift-boarding,
              position, radius, finishRegionIds? (run-start) }],
  signs: [{ position, yawDeg, label, difficulty }],
}
```

## Pistas são semânticas, não paredes

`PisteTrackingSystem` responde por tick: `currentPisteId`, `nearestPisteId`,
`distanceFromCenterline`, `insideKnownPiste`, `offPiste`. Distância
ponto→segmento sobre a centerline (XZ), busca incremental com cache do
segmento + hysteresis de entrada (meia-largura) e saída (meia-largura + 4 m).
Sair da pista nunca teleporta nem bloqueia.

## Uma run ≠ uma piste

A run é a descida que o jogador **realmente** fez:

```text
BLUE A → OFF-PISTE → RED A
```

- `RunState { status: IDLE|RUNNING|FINISHED|ABORTED, index, startTick,
finishTick, elapsedTicks }` — 100% tick-based (nunca `Date.now()`).
- Começa ao cruzar uma região `run-start`; congela numa `run-finish`
  **associada àquela largada** (`finishRegionIds`, P12.1 B — associação
  explícita validada no construtor do RunSystem; chegar em cima de um gate
  incompatível deixa a run RUNNING). **Congelar stats ≠ congelar física**:
  o jogador continua deslizando até o lift.
- Tempo de corrida tem UMA definição: `elapsedTicks × fixedDt` (ticks
  efetivamente rideados) — HUD e result overlay leem o mesmo valor que
  `RunStats.timeSec`.
- `RunStats`: tempo, distância, vertical, max/avg speed, clean carve, skid,
  airtime, falls (transições RIDING → FALLEN da FSM de condição do rider,
  P8 — o sinal físico do gatilho vive em `RiderConditionSystem`/
  `docs/PHYSICS.md`). Score final vem depois.
- `RunRoute` registra a sequência piste/off-piste com hysteresis.
- Embarcar no lift com run RUNNING **interrompe** a run (P12.1 B): status
  `ABORTED`, fora de `completed`/sessão; outra run começa ao alcançar uma
  largada válida depois do desembarque. Distância/velocidade/desnível do
  transporte nunca entram nas stats (a run já terminou no embarque e a
  próxima reset referência/rota/stats na própria largada).

## Lift

- `LiftPath`: polilinha com parametrização por arco (posição/tangente por s).
- Cadeiras: fases igualmente espaçadas (`len/chairCount`) avançadas por
  `cableDistance` (metros integrados a `speed × speedScale`).
- FSM: `RIDING → LIFT_BOARDING (~1,2 s, zera velocidade) → ON_LIFT (player
segue a cadeira kinematicamente: setTranslation/setLinvel por tick; física
da prancha suspensa; airtime zerado) → DISEMBARKING (1 tick) → RIDING`.
- Embarque: dentro da região de embarque + `interactPressed` (F / gamepad Y)
  - grounded + velocidade horizontal < 4 m/s.
- Desembarque: a 2 m do fim do path → teleporta ao `exitSpawn` (yaw do spawn,
  ~2 m/s na direção de saída). Skip (H) e velocidade 1x↔4x (G) são **edges no
  InputSnapshot** → replayáveis.
- A subida é física no mesmo mundo: câmera, terrain e chairs visíveis.

## Sessão

`MountainSession` (app-side) acumula `runs: CompletedRun[]`, `liftsTaken` e
totais (distância/vertical/airtime/falls). Nada persiste em servidor ainda.

## Graybox (placeholder consciente)

`buildGrayboxMountain({ cellSize })`:

- Função analítica de altura (perfil da crista por estações + cúpula + fea-
  tures: headwall/compressão do black, bacia freeride, platôs, contenção).
- Grooming (P8): reamostragem da centerline a 4 m, **arredondamento dos
  doglegs da linha em XZ** (o vinco de dobra criava wrinkle de alturas que
  lançava o jogador no meio da pista), suavização, **perfil monotônico por
  PAVA** (regressão isotônica — clamp por amostra criava quinas convexas que
  viravam lançamento balístico) + arredondamento das juntas, kicker do black;
  mistura na malha dentro de `width/2 + 12 m` e máscara `groomed` (índice da
  pista → tint visual/debug).
- Ondulação off-piste forte foi **redesenhada** (P8): rolos suaves de baixa
  amplitude e wavelength longa — macro terreno legível, nunca sequência de
  saltos (o residual é trabalho do surface follow, `docs/PHYSICS.md`).
- Layout: summit (556 m) → BLUE/RED/BLACK → mid ridge (300 m) → base (40 m);
  lift na crista leste (path a +12 m do terreno, seat −4 m).
- **Base plana de verdade (P8)**: o antigo "funil de drenagem" gaussiano
  apontando ao lift foi removido — nenhuma região navegável EXIGE inclinação
  para propulsão; o runout plano se atravessa patinando (skate).
- Regiões: 3 starts, finish comum, boarding. Signs ← BLUE ↓ RED → BLACK.

## Debug

- **F2**: centerlines por dificuldade, bordas de largura, anéis de região,
  lift path no mundo.
- HUD: RUN (#/tempo/status), PISTE (atual/mais próxima/distância), prompt de
  embarque, TRANSPORT e SESSION no overlay (F3).

## Contrato com o Blender

Ver `docs/MOUNTAIN_BLENDER_CONTRACT.md` — o runtime já consome exatamente os
dados que o export futuro produzirá (`pistes.json`, `lifts.json`,
`gameplay.json` + `terrain.glb`).

## Fontes de terreno (P9)

Duas fontes, mesma camada de consumo:

1. **Procedural (graybox/sintéticas):** `TerrainGrid` assado → trimesh do grid
   (`createTerrainCollider`). Permanece como fixture de testes/regressão
   (`#graybox` no app).
2. **Autorada (El Colorado, default):** `terrain.glb` → `MeshTerrain`
   (src/render/mountain/MeshTerrain.ts) extrai TERRAIN_GAME e entrega o MESMO
   buffer para o visual e para `createTrimeshCollider` (ADR-019). Para
   montanhas autoradas o TerrainGrid NÃO é fonte de forma.

O `MountainLoader` (src/simulation/mountain/loader/) converte os JSONs do
Blender (Z-up, nomes crus) em `MountainDefinition` validada (ADR-020); os
sistemas (PisteTracking/Run/Lift/Session) não mudaram.

Consultas de terreno: gameplay consulta só via raycast do port; torres/placas
usam raycast do mesh em tempo de carga. Debug: F2 (topologia completa com
estações/saídas/labels), F5 (overview dev).
