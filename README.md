# Snowdown

Jogo 3D de snowboard em terceira pessoa para navegador (desktop primeiro),
ambientado no **PinePeak Mountain Resort**: 5 pistas, 3 teleféricos, vila na
base, lago congelado e florestas densas num vale cercado de cordilheiras
low-poly.

- **Stack:** TypeScript · Vite · Three.js · Rapier 3D (WASM) · Vitest
- **Arquitetura:** simulação autoritativa com timestep fixo (60 Hz); Three.js
  apenas renderiza o estado interpolado. Ver [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
```

## Scripts

| Comando              | Descrição                               |
| -------------------- | --------------------------------------- |
| `npm run dev`        | Servidor de desenvolvimento             |
| `npm run build`      | Typecheck + build de produção (`dist/`) |
| `npm run preview`    | Sirve o build de produção               |
| `npm test`           | Vitest (run única)                      |
| `npm run test:watch` | Vitest em watch                         |
| `npm run typecheck`  | `tsc --noEmit`                          |
| `npm run lint`       | ESLint                                  |
| `npm run format`     | Prettier (write)                        |

## Como jogar

- Escolha o modo (`1` Simple / `2` Pro) na tela inicial. Você começa no cume,
  olhando a **Summit Line**.
- **Descidas cronometradas:** passe pelo portal de largada de uma pista; a
  corrida termina na chegada associada (vila, base do Pine Lift ou base do
  Ridge Lift). Cada pista tem metas de 🥇/🥈/🥉 e o melhor tempo fica salvo
  no navegador.
- **Truques:** kickers (rampas com linha azul) espalhados pelas pistas. No
  ar, `A`/`D` gira (360/720/1080), `S`/`W` fazem backflip/frontflip e `C`
  faz grab — o grab muda com a direção na hora de agarrar: neutro = Indy,
  `W` = Nose, `S` = Tail, `Shift` = Method. Pousar torto derruba; pousar
  reto vale **Pouso perfeito** (×1,5). Truques limpos em sequência sobem o
  **combo** (até x5).
- **Terrain park:** a Village Descent tem uma linha de kickers S/M e jib
  boxes — deslizar em cima de uma box vale **Boardslide** (pontos por tempo).
- **Flocos:** 111 flocos ❄ nas pistas (os dourados ficam no ar, sobre os
  kickers).
- **Teleféricos:** pare na área de embarque (freie com `Shift`) e aperte
  `F`. No lift: `G` acelera, `H` pula para o topo. Os lifts são
  destacáveis: a cadeira solta do cabo e anda devagar nas estações (30% da
  velocidade), depois segue a 6 m/s (Summit Express) ou 5 m/s (Pine/Ridge).
- **Pé da frente:** no menu, escolha Regular (esquerdo à frente) ou Goofy
  (clique ou `G`); fica salvo. Descendo de costas (cauda à frente) o rider
  vira o corpo e anda em switch.
- **A pé:** parado ou devagar, **segure `V`** para soltar a prancha e andar
  com ela na mão. `WASD` é relativo à câmera (`W` se afasta dela, `S` vem
  na direção dela, `A`/`D` para os lados): o rider vira para onde você
  aponta e anda sempre de frente; a câmera fica parada e só se ajeita atrás
  de você quando você anda para longe. Segure `V` de novo para encaixar. Um toque em `V` continua sendo remada.
- **Mapa de pistas:** `M` mostra o mapa do resort com sua posição, recordes e
  medalhas.
- Árvores, rochas, casas e redes são sólidas — bater em alta velocidade
  derruba.

| Tabela de pistas | Dificuldade | Comprimento |
| ---------------- | ----------- | ----------- |
| Summit Line      | 🔴 vermelha | 1,8 km      |
| Pine Traverse    | 🔵 azul     | 1,5 km      |
| Ridge Run        | ⚫ preta    | 1,4 km      |
| Lake Route       | 🟢 verde    | 0,9 km      |
| Village Descent  | 🟠 laranja  | 1,0 km      |

## Controles

Dois controladores, **a mesma física** (docs/GAMEPLAY.md, ADR-013).

| Ação                                 | Simple                   | Pro                | Gamepad |
| ------------------------------------ | ------------------------ | ------------------ | ------- |
| Steering / lean                      | `A`/`D`                  | `A`/`D` (reduzido) | stick X |
| Giro no ar                           | `A`/`D`                  | `A`/`D`            | stick X |
| Peso nariz/cauda                     | sugestão ao assist       | `W`/`S`            | stick Y |
| Heel / toe edge                      | sugestão (`Q`/`E`)       | `Q` / `E` direto   | LT / RT |
| Pop                                  | `Espaço`                 | `Espaço`           | A       |
| Brake / skid                         | `Shift`                  | `Shift`            | B       |
| Tuck / grab no ar                    | `C`/`Ctrl`               | `C`/`Ctrl`         | X       |
| Remar (plano)                        | `V`                      | `V`                | RB      |
| Soltar/encaixar prancha (segurar)    | `V` (0,5 s)              | `V` (0,5 s)        | RB      |
| Embarcar no lift                     | `F`                      | `F`                | Y       |
| Mapa de pistas                       | `M`                      | `M`                | —       |
| Hora do dia (dia/fim de tarde/manhã) | `T`                      | `T`                | —       |
| Debug overlay / gizmos / telemetria  | `F3` / `F4`+`1–8` / `F9` | idem               | —       |

Hashes úteis: `#simple`/`#pro` pulam o menu · `#low` qualidade reduzida
(sombras 2048, pixel ratio 1, sem floresta distante) · `#debug` HUD técnico ·
`#dream` / `#graybox` mapas antigos de regressão · `F5` câmera aérea ·
`#golden` / `#morning` começam no fim de tarde / de manhã.

## Mundo procedural (PinePeak)

O mapa é gerado em código, de forma determinística, a partir do layout do
trail map (`src/simulation/mountain/pinepeak/pinepeakLayout.ts`, pontos em
pixels do mapa de referência):

- `pinepeakTerrain.ts` — função de altura analítica (maciço + cordilheiras em
  anel + colinas ao sul) assada num heightfield de 5 m; as pistas são
  groomadas com perfil monótono, limite de inclinação por dificuldade e
  limite de curvatura convexa (nenhuma crista lança o rider a 72 km/h).
- `pinepeakMountain.ts` — `MountainDefinition` (pistas, lifts com cabo
  calculado sobre o terreno, largadas/chegadas, spawns, placas).
- `pinepeakFeatures.ts` — kickers, flocos e redes de proteção (sólidas).
- `src/render/mountain/pinepeak/*` — terreno facetado + corduroy, cordilheiras,
  floresta instanciada com LOD, rochas, vila, lifts, mobiliário de pista e o
  mapa de pistas.
- `src/simulation/game/GameSession.ts` — pontuação, combos, medalhas,
  recordes; `src/simulation/systems/TrickSystem.ts` — giros/grabs.

Ferramentas: `node tools/pinepeak/run.mjs /tools/pinepeak/inspect.ts out.png`
(mapa de relevo + estatísticas das pistas), `curvature.ts` (auditoria de
cristas), `edges.ts` (contenção das bordas), `timing.ts` (tempo de geração).

## Investigação (física)

Ferramentas para tuning do snowboard (docs/DECISIONS.md ADR-009):

- **Telemetria** — amostras por tick `{tick, speed, edgeAngle, skidRatio,
slopeAngle, grounded}` em ring buffer; `F9` baixa o JSON da sessão ao vivo.
- **Cenários headless** — reproduzíveis sem navegador/renderer, com seed fixa:

```ts
import { runScenario } from './src/simulation/scenarios/Scenario';
import { constantSlopeScenario } from './src/simulation/scenarios/definitions';
import { StubPhysicsWorld } from './tests/helpers/StubPhysicsWorld';

const result = runScenario(constantSlopeScenario({ angleDeg: 15 }), {
  physics: new StubPhysicsWorld(),
});
result.finalState; // estado final serializável
```

- **Observáveis no estado** — ground normal, slope angle, airtime e eixos do
  board fazem parte do `PlayerState`; edge/grip/skid/turn radius já existem no
  schema como placeholders zerados até o modelo físico chegar (P2).

## Estrutura

```
src/
  app/          GameApp (composição + main loop)
  simulation/   estado autoritativo, clock 60 Hz, sistemas, RNG com seed
  physics/      port PhysicsWorld + RapierPhysicsAdapter (único acoplado ao Rapier)
  input/        teclado/gamepad → InputSnapshot serializável
  render/       Three.js: cena, câmera, avatar, terreno
  ui/           HUD
  diagnostics/  PerformanceMonitor + DebugOverlay (F3)
  assets/       manifest + carregador
docs/           ARCHITECTURE · DECISIONS · GAMEPLAY · PHYSICS · ASSET_PIPELINE · PERFORMANCE · PROGRESS
```

## Status

Mapa jogável PinePeak (P13) — ver [docs/PROGRESS.md](docs/PROGRESS.md).
