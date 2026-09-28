# Progresso

Data da última atualização: 2026-09-15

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

#### P7 — Montanha contínua (vertical slice) ✅ (2026-09-13)

> **Mudança de direção de produto:** a sequência de "corridas/fases"
> independentes virou UMA montanha contínua navegável. O loop alvo:
> topo → escolher linha → descer → run → stats → lift → topo → nova run,
> sem reload, sem troca de scene, sem menu de level select. O restante do P2
> (edge/pressão) segue na fila, agora em cima deste mundo.

- [x] Camada de dados `src/simulation/mountain/` (sem Three.js): `MountainDefinition`
      (pistes/lifts/regions/spawns/signs) + `TerrainGrid` assado (heights +
      máscara groomed). Three.js/render consomem; nunca definem.
- [x] Montanha graybox (~1,4 × 1,7 km, 520 m vertical): função analítica de
      altura + grooming por corredor; summit, mid ridge, base; BLUE A (22 m,
      suave), RED A (14 m, hairpins), BLACK A (8 m, íngreme + compressão +
      kicker); bacia freeride off-piste BLUE↔RED; 1 chairlift com path próprio.
- [x] `PhysicsWorld.createTerrainCollider` (port): Rapier implementa com
      **trimesh** construída do grid (semântica exata; heightfield nativo
      sondado empiricamente e descartado — ADR-015); StubPhysicsWorld amostra
      bilinear (testes de montanha sem WASM).
- [x] `PisteTrackingSystem`: currentPisteId/nearestPisteId/distance/offPiste
      com hysteresis e busca incremental por segmentos (seam p/ spatial index).
- [x] `RunState` v2 {status IDLE/RUNNING/FINISHED, index, startTick,
      finishTick, elapsedTicks} + `RunSystem` (regiões start/finish, stats por
      tick: tempo, distância, vertical, max/avg speed, carve/skid, airtime,
      falls; rota `RunRoute` piste→off-piste→piste; CompletedRun outbox).
- [x] `LiftSystem` (RIDING → LIFT_BOARDING → ON_LIFT → DISEMBARKING): chairs
      por fase ao longo do `LiftPath` (arc-length), embarque na zona com F
      (gamepad Y) + grounded + < 4 m/s, subida kinemática (sem física de
      prancha), desembarque no exit spawn com vel baixa, dev controls G (1x↔4x)
      e H (skip) **no stream de input** (replayable).
- [x] InputSnapshot v4: interact/interactPressed/liftSpeedToggle/liftSkipToTop.
- [x] Render: malha do terreno (vertex colors: altitude + inclinação + tint de
      pista), lift (cabo, torres, estações, cadeiras InstancedMesh), placas
      ← BLUE / ↓ RED / → BLACK (canvas), fog/far ampliados, debug view F2
      (centerlines, largura, regiões, lift path).
- [x] UI: `ResultOverlay` não bloqueante (stats + ROUTE, Enter/fecha), HUD com
      RUN/PISTE/prompt de embarque, sessão `MountainSession` (runs, lifts,
      totais) sem persistência.
- [x] Loop de aceitação (§31) — spawn topo → blue → off-piste → red → finish →
      stats → lift (F) → topo (G/H) → black → 2ª run → stats: **sem reload,
      sem scene swap, sem menu** (R continua como escape explícito de dev).
- [x] Swap test (§32): mesmo script data-driven em 2 montanhas sintéticas
      diferentes → mesmas transições; nenhum sistema acoplado ao graybox.
- [x] Testes: 146 no total (tracking, run/route/stats, lift, session, swap,
      integração Simulation+montanha com Stub, contrato trimesh×sampler no
      Rapier). Docs: MOUNTAIN_SYSTEM.md + MOUNTAIN_BLENDER_CONTRACT.md.

#### P8 — Rideability: surface follow, quedas e skate ✅ (2026-09-15)

- [x] **A — artime acidental separado em 3 conceitos**: macro terreno (colisão),
      rugosidade de superfície (canal SÓ de sensação) e features explícitas
      de salto. Ondulação off-piste de ±6 m redesenhada para rolos suaves
      (~1,2 m, wavelength ~2×); groomed ganhou perfil monotônico por PAVA +
      doglegs da linha arredondados (quinas convexas lançavam balisticamente);
      kicker do black intocado.
- [x] **Surface follow** (`SurfaceFollowSystem`): retenção conservadora de
      contato — só após tick grounded, inerte no ar, clearance ≤ 0,45 m e
      limiar de decolagem medido **no normal do contato** (2,2 m/s; mundo-vy
      é inútil em encosta). Pop e kicker nunca absorvidos (testes dedicados).
- [x] **Rugosidade feel-only**: cruz de 4 raycasts extras no probe →
      `surfaceRoughness` (0..1) → perde até 15% de grip e soma 0,05 de μ;
      nunca toca colisão. Linha ROUGHNESS no overlay (F3).
- [x] **B — FSM de condição do rider** (`RiderConditionSystem`): RIDING →
      FALLEN → RECOVERING → RIDING determinística; autoridade de controle 0→1
      rampeada (edge/yaw/grip/pop escalam; prancha desliza com μ extra;
      banking some no render). Reset ao embarcar no lift.
- [x] **Gatilho de queda auditado**: sinal PRÉ-impacto — `prev.velocity`
      (último tick no ar) projetado no normal de pouso ≥ 8,5 m/s. O detector
      antigo lia `curr.velocity.y` PÓS-resolução de contato e perdia o
      impacto; a projeção no normal mantém pousos íngremes casados macios
      (kicker pousável). Edge catch: skid instável sustentado (speed ≥ 11,
      slip ≥ 40°, skid ≥ 0,85 por 0,25 s). Extensível a colisões/obstáculos.
- [x] **RunStats.falls observa a FSM** (transição RIDING → FALLEN, exatamente
      1 evento); `detectFall`/`FALL_IMPACT_MS` removidos do RunStats.
- [x] **C — Skate** (`V` / RB): impulso ao longo do boardForward — propulsão,
      nunca velocity set — condicionado a RIDING + grounded + ≤ 8 m/s +
      inclinação ≤ 4° (mordida cai 70% na rampa) + cooldown 0,7 s, tudo em
      `SnowboardTuning`. Input v5 (skate/skatePressed) replayável; teclado V,
      gamepad RB.
- [x] **D — de-hack da graybox**: funil de drenagem do lift REMOVIDO — o
      runout é plano de verdade e se atravessa patinando (nenhuma região
      navegável exige inclinação); comentários de spawn/finish atualizados.
      Lift/estações derivam do terreno (auto-consistente).
- [x] **E — exposição e testes**: HUD RIDER (condição), overlay RIDER/
      ROUGHNESS/SKATE CD. 21 testes novos (FSM unidade + gatilhos; skate no
      plano 40–60+ m com teto; descida neutra e groomed no graybox real
      (Rapier) — zero artime acidental sobre a pista; pop/queda/recovery;
      sem-turbo na descida; subida 2° lenta, 6° desliga; determinismo com
      skate no `randomInput`). 167 no total.
- [x] Playtest no navegador: patinar no runout até o lift, queda + recuperação
      visíveis, kicker do black com voo real, HUD RIDER atualizando.

#### P2 — restante ⬜ (reescrito em P8 — o item antigo estava obsoleto)

> **Correção (P8):** o bloco antigo afirmava "edge angle + engagement
> contínuos" e "grip dependente de edge/pressão" como não implementados —
> **isso já existe desde o P3**: `edgeAngleDeg` contínuo, `edgeGripFactor`
> (mordida/platô/wash-out), `pressureGripFactor`, `slipGripFactor` e o
> orçamento de rotação (`docs/PHYSICS.md`). O trabalho REAL restante é de
> fidelidade geométrica/pressão, listado abaixo.

- [ ] **Sidecut** → raio de curva modelado pela geometria da prancha (hoje:
      resultado observável v/ω, não geometria).
- [ ] **Pressão longitudinal** (nariz/cauda) → engagement real e pop por
      pressão acumulada (hoje: peso só modula grip/scrub; pop é binário).
- [ ] **Fidelidade**: dosagem fina de edge vs. assist, snow conditions
      dinâmicas por setor, trail/spray reagindo a skid.

### P3 — Run/Score e conteúdo ⬜ (parcialmente coberto pelo P7)

- [x] ~~Terreno real (heightfield/trimesh)~~ — grid assado + trimesh (P7); falta GLB real.
- [ ] Score final (RunStats já existe, fórmula não).
- [ ] Snow conditions por setor; asset pipeline com GLB + compressão.

### P4 — Multiplayer/replay ⬜

- [ ] Snapshots por tick no replay (evoluir ADR-005).
- [ ] Networking (fora do escopo atual).

## Dívidas / observações

- Bundle ~3,4 MB (WASM inline do Rapier) — code-split na física quando houver
  tela de loading (ADR-001).
- Replay por tick ainda não é exigido; stream atual é por frame (ADR-005).
- Modo degradado 30 FPS e resolução adaptável são planos (PERFORMANCE.md).
- `StubPhysicsWorld` ignora rotação de corpos e amostra o terreno bilinear —
  cenários com encosta/contato fino rodam contra o Rapier (ver header do stub).
- Montanha graybox é **conteúdo descartável** (MOUNTAIN_SYSTEM.md): os
  sistemas definitivos são os consumidores de `MountainDefinition`.
- Grooming dos corredores é O(células×amostras) por pista no bake (~centenas
  de ms no boot com cellSize 5 m) — aceitável no graybox; revisar quando o
  terreno vier de GLB.
- Sombras do sol seguem o jogador com frustum ±45 m — funciona, mas em
  vista do summit o terreno distante fica sem sombra (aceito no graybox).

#### P9 — El Colorado World Authoring V1 ✅ (2026-09-15)

> Terminologia correta: **topologia derivada dos trail maps + blockout autoral**
> — não "El Colorado real". Ver docs/EL_COLORADO_BLOCKOUT.md.

- [x] Fase A: topologia do resort interpretada dos 3 trail maps + vídeo do app
      oficial → docs/EL_COLORADO_BLOCKOUT.md (grafo nós/arestas antes do terreno).
- [x] Cena Blender reproduzível: `tools/blender/el_colorado_layout.py` (dados
      puros) + `create_el_colorado_blockout.py` → `el_colorado.blend`
      (TERRAIN_GAME 50.451 verts, TERRAIN_SKIRT, 40 pistes, 12 lifts, 83
      gameplay empties, blockout da vila, câmeras/imagem de referência).
      Terreno = campo de controle autoriado + detalhes gaussianos + grooming
      por corredor (sem ruído como estratégia).
- [x] `validate_el_colorado.py` (contrato §41: nomes, props, ganho de lift,
      folga do cabo, z-vs-terreno, duplicatas) — 0 erros, 0 warnings.
- [x] `export_el_colorado.py` → `public/assets/mountains/el-colorado/`:
      terrain.glb (5,8 MB) + pistes/lifts/gameplay.json (~44 KB), determinístico.
- [x] Runtime: `PhysicsWorld.createTrimeshCollider` (Rapier + stub) — visual e
      collider dos MESMOS buffers (ADR-019); `MountainLoader` puro converte
      Z-up→Y-up, normaliza ids e valida (ADR-020); `MeshMountainWorld` (world
      setup); `MeshTerrain` extrai GLB → visual vertex-colored + collider +
      groundY de carga; manifest ganha tipo `json`; Renderer carrega mundo GLB,
      fog/far para 4 km, overview camera F5; F2 com estações/saídas/labels;
      GameApp default = el-colorado, `#graybox` preserva a fixture.
- [x] Testes: 188 no total (+42): conversões/validação do loader, integração
      El Colorado com GLB real (terreno são, lifts acima do terreno, tracking,
      conectividade starts/exits/finishes, loop run+lift por input), trimesh no
      Rapier. tsc/lint/build verdes.
- [x] Playtest ao vivo (§46/§49): spawn no summit → descida na 06 (tracking 1 m)
      → run automática → embarque F no Cóndor → subida 4x → skip H →
      desembarque no topo → nova descida. Sem reload/scene swap/teleporte.
      75 FPS constante. Capturas em dev-captures/p9/.

#### P9.5 — El Colorado Fidelity Pass ✅ (2026-09-15)
- **Fonte da verdade:** `el_colorado.blend` editado à mão é autoritativo (ADR-021); bootstrap congelado (`--force-rebuild`); exporter/validator leem só a cena salva, sem `el_colorado_layout`.
- **Referências (§4-§9):** 30 frames selecionados (18 app3d + 12 GoPro) com manifest commitável (`tools/blender/reference/`); 8 câmeras `REF_APP3D_*` + 13 âncoras `REF_ANCHOR_*` no .blend; `REFERENCES/{APP3D,GOPRO,TRAIL_MAPS,LANDMARKS}` nunca exportam (checado).
- **Terreno (§13-§21, §51-§52):** 251.256 tris (densidade local 8 m/4 m em corredores); silhueta do summit sem bolhas + crista dupla; vale de separação + crista no setor leste; costelas e rollovers na face central; de-trench dos corredores; base com grade/ondulação; validator com query BVH por triângulo, flats permitidos (§20: drop ≥ −20 m).
- **Dressing (§30-§37):** `RESORT_DRESSING` com 10 curvas anotadas (SAFETY/SNOWFENCE/MARKERS/QUEUE/OPENEDGE) → `bake_resort_dressing.py` gera 32 meshes `DRESS_*` no GLB (visual-only; collider segue sendo só TERRAIN_GAME).
- **Runtime (§38):** tint de dificuldade saiu da neve normal — vive só no F2 (`MeshTerrain.setDebugTint`).
- **Perf (§45):** 120 FPS (cap) em summit/central/base/leste; GLB 20,7 MB / 251k tris.
- **Testes:** 188 Vitest ✅ (timeouts de conteúdo ampliados p/ GLB maior) + `test_export_authored.py` prova que o export reflete edição manual (§40); Blender validate/export/report com markers.
- Auditoria ANTES/DEPOIS e incertezas: `docs/EL_COLORADO_FIDELITY.md`. Capturas: `dev-captures/p9.5/`.

#### P10 — Alpine Visual Quality & Piste Refinement ✅ (2026-09-16)

> Meta: a montanha deve parecer um resort andino de verdade — pistas groomed
> legíveis, neve com material, atmosfera e horizonte. Aceitação visual A–H
> com capturas ANTES/DEPOIS em `dev-captures/p10/`.

- **Causa raiz do "pista parece off-piste":** TERRAIN_GAME estava 100%
  flat-shaded → GLB com 752.677 verts duplicados (20,7 MB) e CADA triângulo
  de 4 m renderizado como faceta dura (padrão diamante); somado a resíduo de
  escultura de 0,5-3 m por vértice (hf rms 0,64 m) e costelas de +5,5 m
  cruzando os corredores groomados. Métrica anterior de "lips 5-9 m" era
  artefato de fit linear contaminado por paredões fora da pista.
- **Terreno (Blender, determinístico, replayável):** shade smooth (126k verts
  compartilhados; GLB 20,7 → 7,4 MB); limpeza HF adaptativa (6× gain 0,45:
  hf 0,64 → 0,41); re-groom de corredor a partir das curvas PISTE_* (perfil
  longitudinal suavizado com clamp ±2,5 m + supressão transversa com
  falloff; macro preservado); faces groomadas autoradas (`GROOM_FACE_*`:
  leques central/leste/oeste, vale das Zorras, bacia da base) com difusão
  forte dentro delas (hf 0,28) + difusão anisotrópica na linha de queda
  (acalma transições de grau sem achatar a montanha); passada longitudinal
  corrigida (shift rígido da seção transversa, cap ±1,2 m). Seat → validate
  → export verde em todos os passos.
- **Pegada de groom exportada:** UV map `groom` (TEXCOORD_0.u) no
  TERRAIN_GAME — peso 0..1 derivado das curvas (largura +12 m) — consumido
  pelo material (contrato em MOUNTAIN_BLENDER_CONTRACT.md).
- **Material de neve (SnowMaterial):** injeção em MeshStandardMaterial —
  ruído world-space multi-oitava, corduroy na direção da linha de queda
  dentro do groom (fade por distância, anti-moiré), sastrugi off-piste mais
  rugosa, rocha com borda ruidosa em face íngreme, perturbação de normal
  por gradiente de superfície. Albedo macro continua em vertex colors
  (tint F2 intacto).
- **Céu/atmosfera:** domo gradiente (zênite profundo → horizonte pálido +
  glow solar) + env map PMREM do mesmo gradiente; sol quente no céu NORTE
  (hemisfério sul) com sombras mais leves (intensity 0,72); névoa casada
  com o horizonte.
- **Horizonte:** ANDES_NEAR/ANDES_FAR (anéis autorados no .blend, 72/60
  segmentos com silhueta determinística) + skirt com HorizonMaterial
  (perspectiva aérea por distância, hazeMax por camada) — o F5 lê como bacia
  andina, não "slab" flutuante; overview reenquadrada (fov 58, pitch raso).
- **Infraestrutura:** DRESS_* e BLD_* do GLB agora renderizam (visual-only);
  torres de lift com travessa + polias + faixa laranja, estações com corpo
  em madeira + telhado.
- **Pistas verificadas FISICAMENTE (§5):** `tests/elColoradoRide.test.ts`
  — descida neutra 30 s na GLB real (Rapier): lançamentos involuntários
  (≥1,2 s) ≤ 3 e episódios (≥0,25 s) ≤ 10 — 17 → 9 episódios versus P9.5;
  curvatura transversal no groom ≤ 0,6 m rms; resíduo longitudinal ≤ 0,91 m.
- **Perf:** 120 FPS (cap) em summit/bench/base/vale; 60 FPS no F5 (415k
  tris); GLB 7,4 MB (−64%); Apple Silicon (dev), navegador baseado em
  Chromium/IAB — reportar hardware real ao reproduzir.
- **Capturas:** `dev-captures/p10/{baseline,groom-pass,material-pass,atmosphere-pass,props-pass,final,comparisons}` — antes/depois e pares vs GoPro.

### P12.1 — Estabilização técnica ✅ (2026-09-17)

- [x] **A — Eventos discretos exatamente uma vez:** fila drenada pelo
      primeiro tick consumidor em `Simulation` (multi-tick não duplica,
      quadro 0-tick não perde, double-tap preserva); latch de teclado
      estendido a G/H (bug encontrado no smoke). ADR-022.
- [x] **B — Integridade de corridas/lifts:** `finishRegionIds` (associação
      explícita largada→chegadas, obrigatória, validada no construtor;
      pipeline Blender `finish_region_ids`); embarque interrompe a corrida
      (`ABORTED`, nunca completed — realinha código ao MOUNTAIN_SYSTEM.md);
      tempo único = `elapsedTicks × fixedDt` em HUD/stats/overlay. ADR-023.
- [x] **C — Névoa F5 idempotente:** `FogRestore` (só transições reais);
      restauração exata 480/5400 validada ao vivo em 4 ciclos com hold.
- [x] **D — Assets sem trabalho duplicado:** single-flight (menu+Play
      compartilham 1 operação; rejeição limpa o cache) + personagem por
      prioridade (1 fetch no caminho feliz; falha isolada por candidato).
      Ao vivo: `dream-library.glb` ×1, só `explorer-rigged.glb`.
- [x] Validação: typecheck ✅ · lint ✅ (2 erros pré-existentes do P11
      corrigidos) · testes 45 arquivos/269 ✅ (era 41/232) · build ✅ ·
      smoke browser (agent-browser + preview) com boot SIMPLE, corrida
      RUNNING, embarque→ABORTED ao vivo, skip/desembarque, F5, R, console
      limpo. Relatório: `docs/P12_1_STABILIZATION_REPORT.md`.
- Branch `p12-1-stabilization` (commits `1a67462`…`21759a6`), sem merge.
- **Review de arquitetura pós-entrega (C1–C3):** seam `MountainBundle`
  (builders dream/graybox atrás de `definition+worldSetup+attach`; montagem
  de montanha sai do GameApp, 724→455 linhas no total), `HudViewModel`
  (mapping puro de HUD/prompt/debug — interface é a test surface, format.ts
  testado) e `DebugControls` com segundo adapter + guarda e.repeat.
  `CONTEXT.md` criado como glossário de domínio.

### P12.2 — World shell 🚧 (r8, aceitação visual pendente)

- [x] A–D: bootstrap congelado, grafo das cinco pistas e pipeline Blender→GLB vivo no DREAM.
- [x] R7: meandros authored, cone/saia articulados, cristas leste reduzidas, rim/terraço e drenagem Mirador corrigida; anchors preservados.
- [x] R8: saia norte com esporões, 14 faixas adaptativas; GLB18,67→10,87MB, collider intacto.
- [x] Validação final: 51 arquivos/305 testes TS, 12 testes Python, typecheck, lint, build e create/seat/validate/export passam.
- [ ] E: Explore conseguiu avaliação visual: r7=6,0; r8=5,5/10. A passa com ressalva, B/C falham, D passa. Loop interrompido por estagnação após pivot; aguarda direção visual do usuário.
- [x] F: janela visível mede59,2–60FPS; consulta espacial reaproveitada reduz boot local clique→input31,3s→0,399s (assets prefetched no menu, não cold network).
- Relatório: `docs/P12_2_WORLD_SHELL_REPORT.md`. Branch `p12.2-world-shell`, sem merge/push; milestone não encerrado.

### P12.4 — Lighting & Atmosphere ✅ (branch p12.2-world-shell, sem merge)

- [x] Look dev Blender 5.2 sobre o GLB real do DREAM (`assets/mountains/dream/source/dream_lookdev.blend`, params no text datablock da cena).
- [x] `src/render/LightingSetup.ts` — rig única de sol/céu/ambiente/exposição/fog; `Renderer.ts` só consome (isola P12.3).
- [x] Sol único na composição da referência (SO, ~18°, disco no quadro do hero); sol decorativo do SkyDome removido (B/C contradiam as sombras).
- [x] Fog chase azul progressiva 750/5200 (era 480/5400 lilás); HORIZON azul 0x9fc6ec; haze por camada com valley por altura do mundo × altitude da câmera + dither (overview sai do leite).
- [x] Terreno castShadow + sombras das marcações (InstancedMesh, 1 draw); zênite azure 0x3b84e3; exp 1.25; hemi azul 0.9.
- [x] Dream loop r0→r10 com judge independente: **4,5 → 5,5 → 6,0 → 7,0 → 7,5** (r10: A 7,5 · B 8,0 · C 6,0 · D 6,5 · E 8,0). Capturas `.dream-loop/p124-r{0,4,6,7,8,9,10}/`.
- [x] Performance: render 0,9–2,3 ms/quadro nas 4 áreas (descida/vila/vegetação/overview), 99–402 draw calls — 60 FPS com folga; suíte 51/305 ✅ typecheck/lint/build ✅.
- [x] Handoff P12.3 no relatório: facetas de meio-alcance (normais suaves = wash uniforme do sol rasante — provado por isolamento de pixel), tint azul da sombra, env ~0, filtro de sombra.
- Relatório: `docs/P12_4_LIGHTING_ATMOSPHERE_REPORT.md`. Sem merge/push.

### P12.5 — Auditoria de velocidade e percepção de movimento ✅ (main local, sem merge)

- [x] Auditoria completa do pipeline de movimento (unidades SI, interpolação, relógio, escala GLB↔colisor: Δ 6×10⁻⁵ m). Movimento REAL comprovado correto: deslocamento = ∫|v|dt dentro de 2% (headless determinístico) e derivada da posição = física no navegador (17,40 vs 17,39 m/s).
- [x] `simulationTimeRatio` medido por série de FPS (cruise 60): 1,000 a 30/20/15 FPS e **0,833 a 10 FPS** (cap de 5 substeps = slow-motion documentado; usuário roda a 60 — sem alteração de limites).
- [x] Causa raiz (Caso C): a compensação de lag da câmera r36 era anulada pelo piso `minFollowDist` acima de ~5,5 m/s → lente a **2,3 + 0,27·v m** do rider (10 m a 90 km/h), encolhendo o rider com a velocidade. Corrigida com **feed-forward** (`pos += posVel·2/ω·0,8`, XZ, pós-mola/pré-sondas): 4,57/5,20/5,87 m @ 30/60/90 km/h.
- [x] Aproximação de objeto estático medida: taxa = velocidade plena do jogador (ref a 60 m, on-axis e lateral 24,5 m, com projeção em tela). Escala rider visual 2,23 m vs cápsula 1,6 m (nota menor).
- [x] Hipótese visual (ripple transversal no SnowMaterial) implementada e **revertida por falta de evidência**: A/B pareado por uniform deu +1,7% de fluxo inter-frame (ruído). Sem mudança de arte sem medição.
- [x] Instrumentação `src/diagnostics/MotionAuditor.ts` gated por `#motionAudit` (amostrador, cruise control diagnóstico, série FPS, objeto de referência, painel + vídeo composto); testes novos `tests/motionAudit.test.ts`; suíte 53/312 ✅ typecheck/lint/build ✅.
- [x] Judge visual independente do A/B (strips + stills pareados): **SHIP** (9/9/9/10/9) — rider ~1,45× maior, paralaxe clara, zero regressão de material, sem jitter.
- Relatório: `docs/P12_5_SPEED_MOTION_AUDIT.md`; evidências `.dream-loop/p125-audit/`. Sem merge/push.

### P12.3 — Snow & Surface Materials ✅ (branch p12.3-snow-materials, sem merge)

- [x] Look dev Blender first sobre o GLB real do DREAM (`tools/blender/dream_materials_lookdev.py` → `assets/mountains/dream/source/dream_materials.blend`): 5 materiais (groomed/natural/compact/rocha/transição), UV `piste_dir` + `matmask`, renders `.dream-loop/materials-r0..r2/`.
- [x] Corduroy alinhado ao traçado: bake por vértice `pisteDir` (tangente com janela ±2 + média IDW das 4 amostras — mata chevrons/sunburst), fase `dot(P.xz, perp(dir))` contínua, AA em dois níveis (albedo sobrevive a rasante, normal-tilt morre cedo), sulco com normal-tilt perto da câmera, fade 60–220 m. Zero geometria nova.
- [x] Off-piste distinto: sastrugi de vento anisotrópico (albedo ±5%, roughness ±15%, relevo de normal por diferença central); rochas frias cinza-neutro (shader + props instanciados com instanceColor); facetas estáveis de meio-alcance por tamanho de pixel (handoff P12.4 §1); tint azul da sombra reforçado (§2).
- [x] Dream loop com 6 cenas (A–F) + strip de descida B1–B8 e judge independente: **7,5 → 8,75 → 9,5/10 — SHIP, sem regressão**. Capturas `.dream-loop/p123-{base,r1,r3,r4}/`, veredictos `judge-p123-r{1,3,4}.md`.
- [x] Performance (método comparável P12.4): pior caso 2,11 ms/render descida (base 1,48; budget 16,7 — folga >7×); boot +0,3 s pelo bake (2,60→2,92 s wall A/B contra main). FPS visível não medido (rAF suspenso em background — limitação documentada).
- [x] Testes de regressão `tests/meshTerrainPisteDir.test.ts` (4); suíte final 52 arquivos/309 testes ✅ typecheck/lint/build ✅.
- Relatório: `docs/P12_3_SNOW_MATERIALS_REPORT.md`. Branch `p12.3-snow-materials`, sem merge/push.

### P13 — PinePeak Mountain Resort (mundo procedural + gameplay) ✅ (2026-09-26)

- [x] Mundo novo, procedural e determinístico, traçado do trail map de
      referência: 5 pistas (Summit Line 🔴, Pine Traverse 🔵, Ridge Run ⚫,
      Lake Route 🟢, Village Descent 🟠), 3 lifts (Summit Express, Pine Lift,
      Ridge Lift), vila na base, Crystal Lake, cordilheiras em anel. O mapa
      DREAM continua em `#dream` (e o graybox em `#graybox`).
- [x] Pistas groomadas: perfil interpolado (fim da "escada" de 1 m a cada
      4 m), faixa de inclinação por dificuldade, limite de curvatura convexa,
      rampa de saída no cume; contenção garantida em todas as bordas.
- [x] Visual: terreno facetado com corduroy, ~50 mil pinheiros low-poly com
      LOD e colisores de tronco, rochas com neve, vila densa com praça viva,
      lifts de dois cabos com cadeiras nas duas linhas, redes/postes/arcos,
      luz ambiente azulada; 75 fps (1,8 M tris) em Apple Silicon; `#low`.
- [x] Gameplay: largada/chegada com medalhas calibradas por piloto
      automático, recordes locais, kickers sólidos, giros/grabs com combo,
      110 flocos, quedas por colisão e por pouso torto, levantar alinhado.
- [x] Lifts: embarque/subida/desembarque verificados de ponta a ponta nos 3
      lifts; pose sentada, câmera de lift, saídas em declive.
- [x] UI: tela inicial, HUD do jogador (PT-BR), resultado lateral,
      minimapa e mapa de pistas (`M`) desenhados do mundo real.
- [x] Testes novos: descida completa das 5 pistas e ciclo dos 3 lifts no
      Rapier real, invariantes do terreno, GameSession, TrickSystem.


### P14 — Assets Blender: rider animado, pinheiros e lifts vivos ✅ (2026-09-27)

- [x] Rider: biblioteca de animação autorada no Blender sobre o rig Tripo
      (`tools/blender/animate_rider.py`, IK temporário com pés cravados na
      prancha → bake FK): `ride`, `carve_toe`, `carve_heel`, `brake`, `tuck`,
      `skate`, `air`, `grab`, `fall`, `recover`, `seated`. O walk do Tripo e
      os `pose_*` estáticos saem do GLB.
- [x] Runtime: `riderAnimation.ts` (puro, testado) mistura os clips pela
      simulação — cascata skate > freio > tuck > carve > ride no chão; ar/grab,
      queda/recuperação (tempo do clip = `conditionSec`) e cadeira exclusivos.
      Corrigido: o `AssetManager` descartava `gltf.animations` (o walk antigo
      nunca tocava).
- [x] Lifts funcionando: o cabo de TODOS os lifts gira sempre (antes só
      andava com o jogador a bordo); cadeiras reais a cada 30 m (fim das
      cadeiras só visuais); no embarque o cabo do lift ativo se ajusta para a
      próxima cadeira chegar exatamente no fim da espera de 1,2 s.
- [x] `pinepeak-library.glb` (`tools/blender/build_pinepeak_library.py`,
      122 KB): 2 pinheiros em camadas serrilhadas com neve (~210 tris),
      impostor distante (10 tris), cadeira quádrupla, cabeça de torre com
      roldanas/passarela, terminal + bullwheel. Carregada em paralelo e
      aplicada por hot-swap sobre os fallbacks procedurais; bullwheels giram
      na velocidade do cabo e as cadeiras balançam pivotando no grip.
- [x] Botas centradas na prancha: o avatar mede tornozelo→dedos no primeiro
      frame animado e desloca o rider para o meio da bota ficar no eixo da
      prancha (a caixa envolvente era puxada pela mochila).
- [x] Câmera PinePeak no enquadramento da key art: 3,4 m atrás, 1,75 m acima,
      lente 6% mais aberta (rider ~30% do quadro, terço inferior).
- [x] Rastro na neve (`SnowTrail`): sulco fino no carve, raspagem larga no
      freio/derrapagem e no corpo deslizando na queda; esmaece em 25 s.
- [x] Queda custa velocidade: impacto mantém 55% da velocidade horizontal e o
      deslize no chão usa μ 0,3 (antes 0,12). Varrido contra o piloto de
      medalhas: todas as pistas seguem dentro do bronze.
- [x] Multidão da vila = clones do rider (`pinepeakCrowd`): jaqueta recolorida
      no shader, pranchas variadas (sob os pés na fila do lift, fincadas na
      neve na praça), clips `ride`/`stand` (novo clip em pé no Blender).

### P15 — Gameplay + gráficos: fluxo, feedback, truques, look e vila ✅ (2026-09-27)

- [x] **Fluxo das pistas** (`tools/pinepeak/flow.ts` mede perfil e velocidade
      do piloto automático): piso de inclinação por dificuldade (verde 4° →
      vermelha/preta 6°, limitado a 75% da média), rampa de saída em todas as
      largadas, chegada menos amortecida nos platôs e **bermas** nas curvas
      (borda de fora elevada, tan φ = v²κ/g a 14 m/s). Nenhuma pista fica
      abaixo de 25 km/h além da largada; Pine Traverse 105,6 → 93,6 s, 0 quedas.
- [x] **Feedback do carve**: áudio procedural (`SnowAudio`: chiado de borda,
      raspagem com trepidação, baque de pouso/queda, estalo na remada),
      vibração do gamepad, spray em "cortina" jogado para fora da curva,
      trepidação sutil da câmera em alta velocidade.
- [x] **Truques**: 4 grabs (Indy/Nose/Tail/Method, clips novos no Blender),
      back/frontflip, pouso perfeito ×1,5, jib boxes com Boardslide e parque
      na Village Descent (+1 kicker M).
- [x] **Gráficos**: neve com cintilação ao sol, sombras azuladas, groomed
      acetinado × powder com ondulações × placas de gelo; hora do dia (`T`,
      `#golden`, `#morning`); pós-processamento (bloom só no HDR quente,
      grade, vinheta e motion blur radial pela velocidade; desligado no
      `#low`); detalhe na borda das pistas (mudas, montes de neve, pedras) e
      bandeirinhas tremulando.
- [x] **Animação**: o corpo antecipa a curva pelo comando, absorve o pouso e
      cai de dois jeitos (heel senta, toe de joelhos) com recuperações
      próprias.
- [x] **Vila**: 6 tipos modelados no Blender (chalé, chalé em L, hotel, loja
      com toldo, A-frame, casa de pedra) distribuídos por anel, com paleta
      por prédio (madeira, reboco, venezianas, toldo, placa).

### P16 — Queda completa e performance ✅ (2026-09-27)

- [x] Queda: o deslize se esvai (amortecimento 3,2/s) e o rider PARA; na
      recuperação (2,4 s) fica preso no lugar — levanta (clip `recover`/
      `recover_toe`), sacode a neve (`shake`, com punhados de neve) e volta
      a andar do zero, virado para a direção em que vinha (linha de queda se
      ela apontasse morro acima).
- [x] Chegadas de platô cobrem o fim das pistas (o Ridge Run terminava 58 m
      antes do raio da chegada — um rider parado ali ficava preso).
- [x] Performance e carregamento progressivo — ver docs/PERFORMANCE.md (P16).

### P17 — Stance, prancha, andar a pé e lifts destacáveis ✅ (2026-09-27)

- [x] **Pé da frente**: seletor Regular/Goofy no menu (`G`, salvo em
      `localStorage`); goofy espelha o rider e inverte toe/heel. Descendo de
      cauda, o rider gira 180° e anda em **switch** (histerese na velocidade
      ao longo da prancha).
- [x] **Prancha Blender** (`tools/blender/build_snowboard.py`): 1,55 m com
      sidecut, bico/cauda com rise, bordas de aço, base preta, grafismo e
      bindings (base, highback, straps) sob cada bota. A multidão da vila
      usa o mesmo deck, com o top sheet tingido por pessoa.
- [x] **Remada**: o pé de trás empurra na neve ao lado da prancha.
- [x] **A pé**: segurar `V` 0,5 s solta a prancha; caminhada cinemática
      (1,7 m/s, mais lenta morro acima), clips `walk_carry`/`stand_carry`,
      prancha na mão com a base para fora. Controle em terceira pessoa:
      `WASD` relativo à câmera (`InputSnapshot.viewYaw`), o rider gira até
      7 rad/s para a direção e só anda de frente; a câmera a pé mantém o
      próprio rumo (não gira junto com o rider) e só alinha devagar atrás de
      quem anda para longe. Goofy a pé/sentado agora olha para a frente (o
      espelho em Z invertia o peito).
- [x] **Lift**: rider senta mais à frente (a mochila não atravessa o
      encosto) e a prancha fica pendurada no pé da frente. Velocidade 6/5/5
      m/s (era 12/9/9) com **terminais destacáveis** (`detachProfile`: 18 m a
      30% da velocidade, cadeiras se agrupam nas estações). Cabo com volume
      (tubo + linha para a distância), escadas nas torres, bullwheel girando
      pela distância do cabo (não pela cadeira). Cadeira nova (almofadas
      chanfradas, carro do grip com rodas, placa) e terminal com nariz de
      vidro, nervuras, sala de motor e mastro.

### P22 — Animation & character feel ✅ (2026-09-27)

- [x] **Camada corporal dirigida pela física** (`riderBodyDynamics.ts`, pura e
      testada): molas amortecidas por cima da mistura de clips — compressão
      (carga do carve, velocidade, terreno absorvido pelas pernas, pouso
      subamortecido que reverbera), extensão no pop e pernas buscando a neve
      antes do toque, peso nariz/cauda (freio, aceleração, input), tronco que
      dobra sobre a borda de calcanhar e fica alto na de dedo, ombros que
      antecipam a curva e lideram o giro, braços que ficam para trás no spin e
      passam do ponto depois, cabeça estabilizada contra a inclinação,
      microvariação (respiração que aprofunda com o esforço, balanço, olhares).
- [x] **Aplicação no esqueleto** (`SnowboarderAvatar`): quadril desloca/abaixa
      e as duas pernas são re-resolvidas por IK de dois ossos — as botas ficam
      cravadas nas bindings; depois coluna, pescoço/cabeça e braços.
- [x] **Flex da prancha**: vertex shader no deck (camber invertido sob carga,
      chicote no pouso e no pop, torção entre bordas, trepidação).
- [x] **Blending**: taxa por clip (pouso e queda entram secos, freio morde
      rápido e solta devagar, troca de borda acelera com a velocidade), pesos
      renormalizados (soma < 1 afundava para a bind pose), velocidade agacha a
      base sem tuck, skid vira pose de derrapagem (calcanhar → `brake`, dedo →
      carve profundo), pop vai direto para o ar, pernas saem do `air` antes do
      pouso.
- [x] **Switch não é espelho**: o rider não gira mais 180° (isso desfazia
      visualmente todo 180 aterrissado); fica plantado e a postura mostra o
      switch — cabeça por cima do ombro, ombros abertos para a direção de
      viagem, base mais alta e rígida, braços mais abertos.

### P23 — Audio pass ✅ (2026-09-27)

- [x] **`RideAudio`** substitui `WindAudio` + `SnowAudio`: um AudioContext,
      barramentos (prancha, vento, mundo, efeitos), compressor no master e
      *duck* das camadas contínuas nos impactos pesados.
- [x] **Mix contínuo e puro** (`rideAudioMix.ts`, testado): carve limpo (tom
      sobe com ângulo e velocidade, borda de dedo mais brilhante que a de
      calcanhar, panorâmico no trilho carregado — invertido ao andar de
      cauda), canto do gelo, raspagem com trepidação (vira outro som, não o
      carve mais alto), deslize da base com chocalho em neve irregular, pó.
- [x] **Superfície**: fora de pista = pó; pista = compactada, virando gelo nas
      manchas geladas (`iceField`) das rampas íngremes — cada camada muda de
      caráter por superfície.
- [x] **Vento por postura**: corpo (rumble) + assobio do capacete; o tuck
      tira turbulência e deixa o assobio mais alto, estreito e limpo; roupa
      tremulando proporcional à velocidade.
- [x] **Eventos em camadas**: pouso (sub-grave + neve compactando por
      superfície + tapa da prancha + bindings + jaqueta), queda (sequência de
      baques + deslize), pop, troca de borda sob carga (rangido + mordida),
      remada, passos a pé, lift (zumbido do cabo, rangido, trepidação nas
      torres, tranco no embarque/desembarque), multidão perto da base e
      comemoração de truque limpo aterrissado perto dela.

### P20 — Trick & Park overhaul ✅ (2026-09-27)

- [x] **Contrato de park** (`MountainDefinition.kickers`, `parkGeometry.ts`):
      cada jump é uma feature — aproximação, rampa, lip, mesa, knuckle,
      pouso e sweet spot; jibs com `id`/`kind` (box, down box).
- [x] **Jumps moldados pela trajetória** (`pinepeakFeatures.ts`): a mesa
      fica sob o voo de projeto, a face de pouso converge para ele e uma
      transição devolve à neve; ombros inclinados em vez de paredes; faixa
      própria (linha central sempre livre). Modelo de voo calibrado contra
      o Rapier (`tests/pinepeakPark.test.ts`): devagar → knuckle, projeto →
      sweet (impacto ~0,5 m/s), rápido → long (pesado).
- [x] **Preparação**: pop carregado (segurar agacha, soltar pula; toque =
      pop pequeno), bônus de timing na lip, tempo de coyote; wind-up da
      aproximação vira rotação inicial; spin/flip com inércia (soltar não
      para na hora) e "spotting" que esquadra rotações lentas perto da neve.
      O pop agora gasta primeiro a velocidade que entra na neve (antes a
      retenção de contato engolia pops no tick de pouso).
- [x] **Risco e identidade**: nota de pouso contínua (rotação que sobrou,
      ainda girando, grab até o chão, zona do pouso, impacto, borda) →
      stomped / clean / sketchy (perde velocidade, quebra combo) / crash.
      Pernas preparadas absorvem +3 m/s de impacto — o juiz de truques e a
      queda por pouso duro usam o MESMO limiar. Nomes com FS/BS por stance,
      Switch, grade; pontos por contexto (switch, tamanho, pop na lip,
      amplitude, qualidade do grab) e repetição com retorno decrescente.
- [x] **Jibs de verdade**: ângulo de entrada, estilo pela prancha (50-50,
      boardslide, nose/tail press), equilíbrio (centro + borda + oscilação),
      saída alinhada ou pop out; borda cravada no box derruba.
- [x] **Corpo e som**: agachamento ao carregar, sketchy cambaleia e gira os
      ombros, braços de equilibrista no box; grind do box, batida ao subir,
      pouso sketchy raspando, torcida só para pousos limpos.

### P21 — Mountain language & asset pass ✅ (2026-09-27)

- [x] **Biblioteca Blender** (`build_park_library.py`, ver ASSET_PIPELINE):
      placas, quadro de largada, pórtico de cronometragem, arco inflável de
      chegada, grades de corral, cabine, cordas de bambu, bandeiras,
      marcadores de trilha e bancos de neve, com LOD1.
- [x] **Leitura a 80 km/h**: placa de tamanho do salto (S/M/L na cor do
      park, mesa, pouso, velocidade ideal) na aproximação, bandeiras em pares
      na cor do tamanho, corda separando a faixa, tinta na neve (lip e bordas
      azuis, knuckle laranja, sweet spot tracejado, chevrons).
- [x] **Largadas e chegadas**: pórtico com banner, quadro com extensão,
      desnível, inclinação, saltos, ouro e **recorde pessoal** (repinta
      quando cai), cabine e corral; chegada com arco, corredor de grades e
      bandeiras; chegadas das bases com pórtico próprio; portal TERRAIN PARK.
- [x] **Pistas e lifts**: marcadores numerados com o símbolo de
      dificuldade ao longo das bordas; placas de embarque/desembarque com
      extensão e tempo de viagem.
