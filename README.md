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

| Comando | Descrição |
| --- | --- |
| `npm run dev` | Servidor de desenvolvimento |
| `npm run build` | Typecheck + build de produção (`dist/`) |
| `npm run preview` | Sirve o build de produção |
| `npm test` | Vitest (run única) |
| `npm run test:watch` | Vitest em watch |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm run format` | Prettier (write) |

## Controles (bootstrap)

| Ação | Teclado | Gamepad |
| --- | --- | --- |
| Mover | `WASD` / setas | stick esquerdo |
| Pulo | `Espaço` | A / Cross |
| Freio | `Shift` | X / Square |
| Tuck | `Ctrl` / `C` | Y / Triangle |
| Debug overlay | `F3` | — |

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
