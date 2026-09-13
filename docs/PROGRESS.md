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

### P2 — Primeiro snowboarder jogável ✅ (2026-09-12, parte 1)

- [x] Pista graybox: início suave 8° → encosta 18° (120 m) → plano → rampa
      20° → zona de pouso → run-out; segmentos = waypoints + cuboides
      rotacionados (mesmos dados para física e render).
- [x] Ground probing por raycast (3 raios): grounded, groundPoint,
      groundNormal (média), slopeAngle, distanceFromGround, airtime.
- [x] Board frame explícito: boardForward/Lateral/Up + surfaceNormal.
- [x] Modelo rudimentar: gravidade (Rapier), alinhamento parcial ao solo
      (só componente para-dentro), aceleração morro abaixo emergente,
      friction longitudinal, lateral grip (carve emerge), drag, pop ao longo
      de boardUp, pouso realinhando velocidade.
- [x] Input temporário: A/D ou analógico = steering intent (sem Pro mode).
- [x] Visual só primitivas: cápsula (corpo) + caixa fina (board), banking
      visual; câmera orbita com o yaw.
- [x] Cenário `graybox-track` (Rapier headless): desce ~42 m, >10 m/s, voo de
      rampa > 0,4 s, pousa na bacia; determinismo 2× idêntico.
- [x] PHYSICS.md documentado (ground detection, board frame, decomposição de
      velocidade, onde a física é aplicada).

#### P2.5 — Qualidade mecânica ✅ (2026-09-12)

- [x] Regimes distinguíveis: straight / CLEAN CARVE / PARTIAL SKID / FULL SKID
      / brake / excessive edge / perda de grip (gelo) — um único modelo
      demanda-vs-grip, sem casos especiais.
- [x] Estado explícito do board: edgeSide, edgeAngle, edgePressure, grip,
      skidRatio, turnRadius, boardHeading, velocityHeading, slipAngle.
- [x] `SnowboardTuning` centralizado (curvas smoothstep testadas + superfícies
      packed/ice/powder) — zero constantes em sistemas.
- [x] Slip angle como componente do skid (feedback: slip solta o edge).
- [x] Brake = plow de contato + edge liberado (sem multiplicador de velocidade).
- [x] J-turn emergente da física + `JTurnDetector` (padrão na telemetria).
- [x] Cenários medidos: straight v(1/5/10), carve (raio/slip/perda), skid
      (gelo × packed; brake), J-turn scriptado ≥90° com perda morro acima.
- [x] HUD/overlay: EDGE STATE colorido (critério de aceitação) + SLIP, EDGE,
      GRIP, TURN RADIUS, headings.

#### P3 — Dois controladores, uma física ✅ (2026-09-12)

- [x] `SnowboardControlIntent` + `AssistSettings` (autoEdge/autoPressure/
      autoBalance/turnStabilization) + `ResolvedControls`.
- [x] Simple: assist decide edge/peso/pressão com teto e lag (não-ótimo).
- [x] Pro: LT/RT (ou Q/E) mandam no edge; lean reduzido; assist reduzido.
- [x] Física única: autoridade de yaw × edge engagement; brake/tuck analógicos;
      scrub cinético movido para o componente lateral (correção física).
- [x] Menu pré-corrida + lock de modo por corrida + R para reiniciar.
- [x] Critérios testados: Simple completa a graybox; Pro sem edge vira <35°
      (com edge >2×); carve Pro preserva mais velocidade que Simple a 90°;
      mesma sequência de controles → mesmos estados nos dois modos.

#### P3.5 — Percepção de movimento ✅ (2026-09-12)

- [x] ChaseCamera: spring/damper crítico (vertical macio), look-ahead,
      blend yaw↔velocidade, collision avoidance por probe injetada,
      clearance de solo, FOV dinâmico (curva do milestone), roll ≤ ±5°,
      antecipação de pouso sem snapping, shake/dip por impacto.
- [x] Feedback provisório: vento procedural (WebAudio), speed lines
      (canvas), landing impulse — intensidade ∝ dados, toggles F6/F7/F8/F10.
- [x] Overlay: linhas CAM (fov/roll) e FEEDBACK (estado dos toggles).
- [x] Captura de debug reproduzível a 30/60/90 km/h: fov 67,5/70,9/74,9°,
      wind 0,029/0,117/0,264, lines 0/0/13% — física idêntica.
- [x] FIX bug do horizonte: o spring do look herdava a rigidez vertical macia
      da posição (k=1) e atrasava ~7,4 m na descida → câmera no horizonte
      (erro de mira 13°→31° crescente). Look agora com mola uniforme + mira ao
      longo da velocidade em terreno íngreme: erro estável ≤ 6,5°. Regressão
      em ChaseCamera.test.ts.

#### P2 — restante (edge/pressão) ⬜

- [ ] Edge angle + edge engagement contínuos.
- [ ] Grip lateral dependente de edge/pressão (hoje constante quando grounded).
- [ ] Sidecut → raio de curva modelado.
- [ ] Pressão longitudinal e pop por pressão.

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
