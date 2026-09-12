# Snowdown

Jogo 3D de snowboard em terceira pessoa para navegador (desktop primeiro).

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

## Controles

| Ação                       | Teclado                                                                      | Gamepad            |
| -------------------------- | ---------------------------------------------------------------------------- | ------------------ |
| Steering (virar)           | `A`/`D` ou `←`/`→`                                                           | stick esquerdo (X) |
| Pulo (pop)                 | `Espaço`                                                                     | A / Cross          |
| Freio (skid)               | `Shift`                                                                      | X / Square         |
| Tuck (menos drag)          | `Ctrl` / `C`                                                                 | Y / Triangle       |
| Debug overlay              | `F3`                                                                         | —                  |
| Gizmos de debug (layer)    | `F4`                                                                         | —                  |
| Gizmos individuais         | `1`–`8` (normal, velocidade, forward, lateral, ray, collider, COM, steering) | —                  |
| Exportar telemetria (JSON) | `F9`                                                                         | —                  |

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

Bootstrap executável concluído (milestone P1). Próximo passo: modelo físico
do snowboard (edge/grip/carve) — ver [docs/PROGRESS.md](docs/PROGRESS.md).
