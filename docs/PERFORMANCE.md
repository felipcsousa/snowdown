# Performance

## Targets

- **60 FPS** em desktops intermediários (ideal).
- **30 FPS** como modo degradado (plano; não implementado ainda).
- Resolução adaptável (plano).
- Carregamento progressivo de assets.

## Orçamento por frame (16,6 ms @ 60 Hz)

| Item                   | Budget    |
| ---------------------- | --------- |
| Simulação (1–2 ticks)  | ≤ 2,0 ms  |
| Render (draw + upload) | ≤ 10,0 ms |
| UI/DOM (HUD, overlay)  | ≤ 0,5 ms  |
| Folga                  | restante  |

## Instrumentação (já ativa)

- `PerformanceMonitor`: FPS (janela de 1 s), frame time médio/máximo (janela
  de 120 frames), tempo de simulação, passos por frame, tempo de render.
- `DebugOverlay` (F3): adapter de física, tempos, accumulator/alpha, draw
  calls e triângulos do `renderer.info`.
- HUD: tick e clock da simulação sempre visíveis.

## Decisões atuais que afetam performance

- **Bundle:** o pacote `rapier3d-compat` embute o WASM em base64 → chunk único
  de ~3,4 MB min / ~1,26 MB gzip. Aceito no bootstrap (ADR-001); mitigação
  futura: code-split com import dinâmico da física + tela de loading.
- **Sem alocação por tick:** `Simulation` usa estados prev/curr pré-alocados
  com cópia de campos.
- **Pixel ratio** limitado a `min(devicePixelRatio, 2)`.
- Sombras: 1 luz direcional com frustum de ~90 m seguindo o jogador.

## Plano (modos degradado e adaptativo)

1. Medir com `PerformanceMonitor` → gatilho (ex.: frameMsAvg > 22 ms por 3 s).
2. Degradar em degraus: pixel ratio 2 → 1.5 → 1.25 → 1.0; sombras off;
   grid/detalhes off; fog mais cedo (culling).
3. Expõe "resolução adaptável" como política no `Renderer`, não espalhada.
4. Quando houver terreno grande: frustum culling por chunk + LOD.

## Regras

- Otimizar somente com medição (overlay F3), nunca por especulação.
- Qualquer feature nova de render precisa manter o budget da tabela acima ou
  registrar exceção aqui.

## P9 (El Colorado blockout) — medições

- Terreno: 50.451 vértices / 100.000 triângulos; terrain.glb 5,8 MB; JSONs ~44 KB.
- Collider: trimesh 100k triângulos (mesmo mesh do visual); raycasts de gameplay
  inalterados (port). Construção do collider no boot: imperceptível na carga.
- Carga dev local: ~2–3 s do modo até o primeiro frame (GLB + 3 JSONs).
- FPS: 75 constante (summit, face, base, overview F5, corredor de lift).
- Draw calls: dezenas (terreno 1, skirt 1, ~12 lifts instanciados, placas, F2).
- Budget de 16,6 ms mantido; sem streaming/LOD (não exigido na medição).
