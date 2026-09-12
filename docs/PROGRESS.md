# Progresso

Data da última atualização: 2026-09-12

## Milestones

### P0 — Contexto mestre e regras do projeto ✅ (2026-09-12)

- [x] Stack definida e documentada (TS, Vite, Three.js, Rapier, Vitest).
- [x] Fronteiras de arquitetura registradas (ARCHITECTURE.md).
- [x] Regras: simulação sem DOM/Three.js, timestep fixo, serialização, seed.
- [x] Documentos base criados.

### P1 — Bootstrap do runtime ✅ (2026-09-12)

- [x] Vite + TypeScript strict + build de produção.
- [x] ESLint (flat) + Prettier + Vitest.
- [x] Cena mínima: câmera chase, luzes, plano, cápsula do jogador.
- [x] Rapier inicializa via compat (WASM); chão estático + cápsula dinâmica.
- [x] `SimulationClock` com accumulator, clamps e proteção contra spiral of death.
- [x] HUD: FPS, tick, posição, velocidade, grounded, clock da simulação.
- [x] Debug overlay (F3) + PerformanceMonitor.
- [x] Input: teclado + gamepad → `InputSnapshot` serializável com edges.
- [x] Interpolação prev/curr por alpha no render.
- [x] Locomoção placeholder documentada como tal (ADR-008).
- [x] Testes: 38 passando — clock (60/120 Hz, spiral), determinismo da simulação,
      serialização, RNG com seed, interpolação, input, integração Rapier (WASM).

### P1.5 — Infraestrutura de investigação ✅ (2026-09-12)

- [x] Observáveis físicos no estado da simulação (`BoardSensingSystem`):
      ground normal, slope angle, airtime, board forward/lateral.
- [x] Placeholders estáveis de snowboard no schema (edge angle, grip,
      skid ratio, turn radius = 0) — overlay e telemetria já expõem.
- [x] `TelemetryRecorder`: série por tick `{tick, speed, edgeAngle, skidRatio,
    slopeAngle, grounded}`, ring buffer, export JSON (F9 no jogo).
- [x] Cenários headless reproduzíveis: `flat-ground`, `constant-slope`,
      `free-fall`, `landing` — seed fixa, sem renderer/DOM.
- [x] DebugOverlay rico (F3): FPS, frame time, tick, steps/frame, velocidade,
      km/h, grounded, ground normal, slope, board fwd/lat, edge, grip, skid,
      turn radius, airtime, telemetria.
- [x] Debug gizmos (F4 + teclas 1–8): surface normal, velocity, forward,
      lateral, ground ray, collider, center of mass, desired steering.
- [x] `BodyDesc.rotation` (quat) no adapter → encostas no Rapier.
- [x] ADR-010: atrito zerado nos colliders (nossa camada é dona do grip) —
      descoberto pelo cenário de encosta que não deslizava.
- [x] Testes: 58 no total — timestep fixo, queda gravitacional, contato,
      slope real (Rapier), determinismo cenário×2, telemetria, gizmos.

### P2 — Modelo físico do snowboard ⬜ (próximo)

- [ ] Edge angle + edge engagement contínuos.
- [ ] Atrito anisotrópico (longitudinal vs lateral) → carve/skid emergente.
- [ ] Sidecut → raio de curva.
- [ ] Pressão longitudinal e pop.
- [ ] `BoardState` deixando de ser stub.

### P3 — Run/Score e conteúdo ⬜

- [ ] Percurso, checkpoints, tempo, score.
- [ ] Terreno real (heightfield/trimesh) + snow conditions.
- [ ] Asset pipeline com GLB real + compressão.

### P4 — Multiplayer/replay ⬜

- [ ] Snapshots por tick no replay (evoluir ADR-005).
- [ ] Networking (fora do escopo atual).

## Dívidas / observações

- Bundle ~3,4 MB (WASM inline do Rapier) — code-split na física quando houver
  tela de loading (ADR-001).
- Replay por tick ainda não é exigido; stream atual é por frame (ADR-005).
- Modo degradado 30 FPS e resolução adaptável são planos (PERFORMANCE.md).
- `StubPhysicsWorld` ignora rotação de corpos — cenários com encosta rodam
  contra o Rapier (ver header do stub).
