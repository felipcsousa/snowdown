# Decisões

Registro de decisões de arquitetura (formato ADR curto). Decisões novas são
adicionadas no fim; não reescreva entradas antigas.

---

## ADR-001 — Rapier via `@dimforge/rapier3d-compat`

- **Status:** aceita (2026-09-12)
- **Contexto:** o stack exige Rapier 3D via WASM. O pacote `@dimforge/rapier3d`
  entrega o `.wasm` como arquivo separado e exige plugin/config de bundler;
  `@dimforge/rapier3d-compat` embute o WASM em base64 e carrega com
  `await RAPIER.init()`.
- **Decisão:** usar `rapier3d-compat`. Custo: bundle maior (~3,4 MB minificado,
  ~1,26 MB gzip — dominado pelo WASM inline). Benefícios: zero configuração de
  bundler, funciona igual em dev/build/Vitest (Node) e simplifica code-split
  futuro (carregar a física sob demanda).
- **Consequências:** acompanhar o budget em PERFORMANCE.md; se necessário,
  migrar para `@dimforge/rapier3d` + plugin WASM — a fronteira
  `PhysicsWorld` isola essa troca no adapter.

## ADR-002 — Timestep fixo com accumulator e limites

- **Status:** aceita (2026-09-12)
- **Decisão:** simulação a 60 Hz (`dt = 1/60`) desacoplada do render. Frame
  delta clampado a 0,25 s e acumulador teto de 5 substeps/frame. Sob overload,
  a simulação desacelera em vez de spiral-of-death. Render interpola com
  `alpha`.
- **Consequências:** 60/120/144 Hz de display produzem a mesma simulação
  (coberto por testes). Hitchs longos fazem o mundo "pular" até 83 ms de
  tempo de simulação.

## ADR-003 — Física atrás de uma port (`PhysicsWorld`)

- **Status:** aceita (2026-09-12)
- **Decisão:** a simulação só conhece a interface `PhysicsWorld` (bodies,
  velocidades, raycast). `RapierPhysicsAdapter` é o único arquivo que importa
  Rapier. Testes usam `StubPhysicsWorld` (Euler determinístico).
- **Consequências:** testes rápidos/offline; troca de engine documentada em um
  único ponto; pequeno custo de indireção no hot path (aceitável).

## ADR-004 — Sem ECS completo nesta fase

- **Status:** aceita (2026-09-12)
- **Decisão:** composição com sistemas pequenos e estado central serializável
  (`SimulationState`). ECS só se o número de entidades dinâmicas justificar.

## ADR-005 — Edges de input calculadas na amostragem

- **Status:** aceita (2026-09-12)
- **Decisão:** `InputManager` gera `InputSnapshot` por frame renderizado, com
  edges (ex.: `jumpPressed`) já resolvidos no snapshot. O stream de snapshots é
  autocontido e é o registro de replay.
- **Nota:** um frame pode alimentar 0..N ticks da simulação; hoje todos os
  ticks do frame usam o último snapshot. Quando o replay por tick for exigido
  (netcode), migrar para snapshots indexados por tick — a serialização já
  suporta.

## ADR-006 — Estado prev/curr pré-alocado para interpolação

- **Status:** aceita (2026-09-12)
- **Decisão:** `Simulation` mantém dois estados mutáveis pré-alocados e copia
  campos por tick. O render lê os dois e interpola. Sem alocação por tick.
- **Consequências:** consumidores não devem guardar referências ao objeto
  retornado por `state` além do frame atual.

## ADR-007 — Tooling: ESLint flat + Prettier + Vitest com testes co-localizados

- **Status:** aceita (2026-09-12)
- **Decisão:** TypeScript strict (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`),
  ESLint flat config com `typescript-eslint`, Prettier, Vitest em ambiente
  Node com testes ao lado do código (`*.test.ts`) e helpers em `tests/`.
- **Consequências:** feedback rápido; integração com WASM do Rapier testável
  em CI sem browser.

## ADR-008 — Locomoção bootstrap = placeholder consciente

- **Status:** aceita (2026-09-12)
- **Contexto:** o milestone 1 não inclui snowboard; algo precisa mover o
  jogador no plano.
- **Decisão:** `PlayerMovementSystem` aproxima a velocidade da intenção do
  jogador (lerp com taxa ground/air) + pulo. Documentado como placeholder —
  será substituído pelo modelo de edge/pressão (PHYSICS.md). Não construir
  regras de gameplay sobre ele.

## ADR-009 — Infraestrutura de investigação antes do modelo do board

- **Status:** aceita (2026-09-12)
- **Contexto:** a física do snowboard exigirá dezenas/centenas de iterações de
  tuning; precisamos medir comportamento, comparar versões e detectar
  regressões antes de escrever o modelo.
- **Decisão:** três instrumentos, todos independentes de renderer/DOM:
  1. **Observáveis no estado da simulação** (`BoardSensingSystem`): ground
     normal, slope angle, airtime, eixos do board + placeholders estáveis
     (edge angle, grip, skid ratio, turn radius = 0) para que o schema de
     debug/telemetria já seja final.
  2. **Telemetria** (`TelemetryRecorder`): série temporal por tick com
     contrato fixo `{ tick, speed, edgeAngle, skidRatio, slopeAngle, grounded }`,
     ring buffer com cap, export JSON (F9 no jogo; `toJSON()` headless).
  3. **Cenários headless** (`runScenario` + `definitions.ts`): flat-ground,
     constant-slope, free-fall, landing — seed fixa, inputs por tick
     determinísticos, executáveis com Stub (rápido) ou Rapier (contato real).
- **Consequências:** o schema de telemetria muda apenas com decisão explícita;
  regressões físicas viram diffs de JSON/telemetria comparáveis.

## ADR-010 — Atrito (friction) pertence à nossa camada, não aos materiais do Rapier

- **Status:** aceita (2026-09-12)
- **Contexto:** descoberto no cenário constant-slope: o combine rule padrão do
  Rapier é **Average**, então chão com `friction: 1` + player com `friction: 0`
  cria μ efetivo 0,5 — o suficiente para segurar uma cápsula numa encosta de
  15° (tan 15° ≈ 0,27), mascarando a gravidade tangente que o modelo do
  snowboard precisa observar.
- **Decisão:** todos os colliders da arena nascem com `friction: 0`
  (e `restitution: 0`); qualquer grip/dissipação será modelado explicitamente
  na nossa camada de física do board.
- **Consequências:** comportamento físico previsível e sob nosso controle;
  cenários de encosta medem só gravidade + modelo. Se um dia precisarmos de
  atrito de contato do solver, será uma decisão de ADR separada.

## ADR-011 — Corpo dinâmico com rotação travada + velocity shaping por tick

- **Status:** aceita (2026-09-12)
- **Contexto:** o primeiro snowboarder jogável precisa descer, virar, saltar e
  pousar sem virar um personagem kinematico completo.
- **Decisão:** o corpo físico continua uma cápsula dinâmica com
  `lockRotations` (Rapier resolve gravidade/contatos); o modelo do snowboard é
  **velocity shaping**: a cada tick, `SnowboardPhysicsSystem` lê a velocidade,
  decompõe no board frame e reescreve `setLinvel` antes da integração. O yaw é
  estado da simulação; a orientação visual vem do board frame, não do rigid
  body.
- **Alternativas descartadas:** (a) corpo kinemático + física 100% manual
  (perde contatos/gravidade do Rapier, duplica trabalho); (b) aplicar forças
  via `applyImpulse` (mais difícil de manter velocidade-alvo estável com
  grip/friction exponenciais).
- **Consequências:** tuning exponencial determinístico e testável headless;
  ground detection é probe por raycast (3 raios) e não callbacks — autoritativo
  e antecipa rampas. Alinhamento de velocidade age **só** na componente
  para-dentro do plano (senão o pulo é apagado — peguei isso nos testes).

## ADR-012 — Modelo mecânico demanda-vs-grip + tuning centralizado + telemetria v2

- **Status:** aceita (2026-09-12)
- **Contexto:** o milestone de qualidade mecânica exige regimes claramente
  distinguíveis (straight / clean carve / skid / brake / excessive edge / loss
  of grip) sem constantes espalhadas e sem "freio multiplicador".
- **Decisão:**
  1. **Orçamento de rotação**: o grip só pode girar a velocidade tangencial
     até `θ_v = a_max·dt/|v_t|`; o não-atendido é o skid
     (`skidRatio = 1 − θ_v/|Δyaw|`) e vira slip cumulativo + scrub cinético
     por superfície. Carve, skid, brake (plow + edge liberado), excessive
     edge e gelo são regimes da mesma composição
     `base × edgeFactor × slipFactor × speedFactor × pressureFactor × snowFactor`.
  2. **SnowboardTuning**: todas as constantes/curvas em um módulo
     (`simulation/tuning/`), curvas = smoothstep puros testados; superfícies
     são dados. Proibido número mágico em sistema.
  3. **Brake** = atrito de plow de contato (μ 0,3 no vLong) + liberação do
     edge; frear com steering produz skid real (slip + scrub). Nenhum
     multiplicador de velocidade.
  4. **J-turn** é executado pela física (carve sustentado morro acima) e
     apenas RECONHECIDO offline por `JTurnDetector` sobre a telemetria — não
     existe comando.
  5. **Telemetria v2** (versão 1 → 2): amostras ganham `slipAngle`, `grip`,
     `boardHeading` para análise mecânica.
- **Consequências:** classificação CLEAN CARVE / PARTIAL SKID / FULL SKID no
  HUD deriva do skidRatio (critério de aceitação); cenários headless medem e
  fixam os números de cada regime (straight t=1/5/10, carve, skid/gelo,
  brake, J-turn ≥90° com perda morro acima).

## ADR-013 — Dois controladores, uma física (Simple/Pro)

- **Status:** aceita (2026-09-12)
- **Decisão:**
  1. Dispositivos produzem `InputSnapshot` v3 analógico (heel/toe, brake/tuck
     0..1, peso ns); um layout de teclado e um de gamepad servem os dois modos.
  2. `ControlIntentResolver` (dentro da simulação, determinístico) converte
     intenção → `ResolvedControls` conforme `ControlMode` + `AssistSettings`.
     A física consome apenas `ResolvedControls` — **modo não chega à física**.
  3. Única mudança mecânica: autoridade de yaw escala com `edgeGripFactor`
     (0,35 base + 0,65×edge) — prancha plana pivota mal; é o que torna
     "virar = colocar edge" verdade nos dois modos e cria o gradiente de
     habilidade do Pro.
  4. Não-otimidade do assist: autoPressure teto 0,75 + rampa 2,5/s (release
     4/s); estabilização damp, não grip.
  5. Modo fixo por corrida (construtor da `Simulation`); menu pré-corrida;
     `R` reinicia. Lock herdado pelo RunManager competitivo futuro.
- **Consequências:** testes provam: mesma sequência de ResolvedControls →
  mesmos estados (uma física); Pro sem edge vira <35° vs com edge >2×;
  carve Pro preserva mais velocidade que Simple na mesma mudança de 90°;
  Simple com steering gentil completa a graybox.

## ADR-014 — Percepção de movimento 100% render, dados-driven e desligável

- **Status:** aceita (2026-09-12)
- **Decisão:**
  1. Toda a percepção de movimento (chase camera com spring/damper,
     look-ahead, vertical smoothing, collision avoidance, FOV dinâmico, roll,
     antecipação de pouso, vento, shake, speed lines, landing impulse) vive na
     camada de render — **nenhum valor destes toca a simulação**.
  2. Curvas centralizadas em `render/cameras/cameraTuning.ts` (FOV 0→65°,
     40→68°, 80→74°, 120→80° km/h; roll ≤ ±5°; wind quadrático; speed lines
     > 85 km/h) — zero números mágicos espalhados.
  3. Collision avoidance via **probe injetada** (raycast do `PhysicsWorld`
     passado pelo GameApp, excluindo o corpo) — o Renderer não conhece física.
  4. Intensidades derivadas de dados da simulação (velocidade, |vy| do
     impacto, airtime) — nunca aleatórias; cada efeito tem toggle próprio
     (F6/F7/F8/F10).
- **Consequências:** captura de debug reproduzível (`motionCapture.test.ts`)
  registra a assinatura a 30/60/90 km/h — FOV 67,5/70,9/74,9°, wind
  0,029/0,117/0,264, speed lines 0/0/13% — provando percepção distinta com a
  mesma física. Ajustes de feel são curvas em um arquivo, viram diff de teste.

## ADR-015 — Terreno do mundo = grid assado → trimesh do próprio grid

- **Status:** aceita (2026-09-13)
- **Contexto:** a montanha contínua (P7) precisa de terreno arbitrário
  rideável (off-piste incluído). O heightfield nativo do Rapier foi sondado
  empiricamente (grades assimétricas, permutação completa 3×3/4×3) e as
  convenções de índice/eixo do binding **não fecharam** com a semântica
  documentada — inaceitável para um contrato sampler×collider exato, do qual
  dependem GroundProbe, câmera e testes.
- **Decisão:** `PhysicsWorld.createTerrainCollider(desc)` recebe o grid
  (row-major, Y absoluto); o Rapier implementa com **trimesh construída do
  grid** (vértices/índices nossos, triangulação fixa a–c–b / b–c–d,
  `FIX_INTERNAL_EDGES`); o `StubPhysicsWorld` amostra bilinear + normais por
  diferenças centrais. O teste de contrato (`Heightfield.test.ts`) valida
  nós exatos e tolerância sub-célula em pontos arbitrários.
- **Consequências:** a mesma triangulação alimenta a malha de render
  (sombras fiéis); o futuro `terrain.glb` naturalmente vira trimesh — o port
  já tem a forma certa. Custo: ~190k tris no graybox (estático, BVH do
  Rapier — OK no boot ~centenas de ms).

## ADR-016 — MountainDefinition: a montanha é dado, não level

- **Status:** aceita (2026-09-13)
- **Decisão:** pistas, lifts, regiões e spawns são `MountainDefinition`
  (dados puros em `src/simulation/mountain/`, sem Three.js) sobre UM mundo/
  UM terreno. `PisteTrackingSystem`, `RunSystem`, `LiftSystem` e
  `MountainSession` consomem **só a definition**; o terreno graybox é
  conteúdo descartável gerado por `buildGrayboxMountain()` (função analítica
  → `TerrainGrid` assado → collider trimesh + malha render). Swap test
  (`tests/mountainSwap.test.ts`) roda o mesmo script data-driven em duas
  montanhas sintéticas e exige transições idênticas.
- **Consequências:** El Colorado (GLB + JSONs, ver
  MOUNTAIN_BLENDER_CONTRACT.md) entra como um novo produtor de definition,
  sem tocar sistemas. Pistas são semânticas com hysteresis — nunca paredes.

## ADR-017 — Lift: FSM de transporte no tick, física da prancha suspensa

- **Status:** aceita (2026-09-13)
- **Decisão:** `RIDING → LIFT_BOARDING (~1,2 s) → ON_LIFT → DISEMBARKING
  (1 tick) → RIDING` vive no `LiftSystem` stepped dentro de
  `Simulation.step`. Enquanto não-RIDING o resolver/snowboard não rodam; o
  player segue a cadeira por `setTranslation`/`setLinvel` (kinemático,
  velocidade = tangente do path) e `airtimeSec` é zerado (não é ar real).
  Cadeiras = fases igualmente espaçadas sobre `LiftPath` (arc-length)
  avançadas por `cableDistance` (m integrados a `speed × speedScale`).
  Dev controls (G 1x↔4x, H skip) são **edges no InputSnapshot v4** — o
  stream de replay continua autocontido; embarque (F / gamepad Y) exige
  zona + grounded + < 4 m/s; skip e speedScale afetam o cabo todo
  (comportamento dev honesto, sem física de cabo).
- **Consequências:** embarcar cancela run RUNNING (lift não é descida);
  desembarque é spawn do definition (exit spawn, yaw e ~2 m/s de saída) —
  nunca teleporte entre scenes.

## ADR-018 — Run contínua por regiões; sessão acumula fora do estado por tick

- **Status:** aceita (2026-09-13)
- **Decisão:** `RunState` v2 `{status: IDLE|RUNNING|FINISHED, index,
  startTick, finishTick, elapsedTicks}` vive no `SimulationState` (escalars,
  copiados no prev/curr); acumuladores variáveis (stats detalhados, rota)
  ficam no `RunSystem` (fora do copyState). Run inicia ao cruzar região
  `run-start` e congela em `run-finish` comum — **congelar stats não congela
  física**. Runs finalizadas vão para um outbox `completed: CompletedRun[]`
  drenado pelo GameApp por frame, que alimenta `ResultOverlay` e
  `MountainSession` (app-side, sem persistência). Timestamps: só ticks.
- **Consequências:** zero `Date.now()` no competitivo; rota
  `piste → off-piste → piste` com hysteresis reflete a descida real
  (run ≠ piste, P7 §6); HUD lê `run.status/elapsedTicks` diretamente.

## ADR-019 — Terreno autorado (P9): malha do Blender é a fonte; trimesh do MESMO mesh

- **Status:** aceita (2026-09-15)
- **Contexto:** o P9 traz o El Colorado autoriado no Blender (`terrain.glb`).
  Manter `TerrainGrid` como fonte separada da forma recriaria a divergência
  visual/física que o contrato do P7 proíbe (§5 do P9).
- **Decisão:** para montanhas autoradas, o collider do Rapier é um trimesh
  construído dos MESMOS buffers `positions/indices` extraídos do GLB que o
  renderer desenha (`TrimeshDesc` no port `PhysicsWorld`; `createTrimeshCollider`
  no adapter e no stub). `TerrainGrid` permanece para graybox/fixtures (opção A
  do §6) — não é mais fonte de forma de conteúdo real.
- **Consequências:** consultas de terreno continuam 100% raycast do port
  (`GroundProbeSystem` intocado); colocação de torres/placas usa raycast contra
  o mesh em tempo de carga. Zero cache de alturas até medição exigir.

## ADR-020 — Exporter/loader: JSONs em coords Blender, conversão no loader

- **Status:** aceita (2026-09-15)
- **Contexto:** §24 do P9 manda pôr a conversão "na fronteira exportador/loader"
  e §43 pede testes de conversão. Blender exporta GLB já em Y-up (padrão glTF),
  mas os JSONs autorais ficariam ambíguos.
- **Decisão:** os JSONs carregam coordenadas Blender (Z-up, +Y = descida,
  `coordinate_system: "blender-z-up"`) e nomes de objeto como ids crus; o
  `MountainLoader` (TypeScript puro, sem THREE) normaliza ids, converte
  `(x,y,z) → (x,z,−y)`, valida referências/metadata e monta a
  `MountainDefinition`. Yaw passa inalterado (demonstrado em teste).
- **Consequências:** conversões e validações são testáveis no Vitest; o
  exporter Python fica burro e determinístico; validação dura falha alto
  (dev/testes) em vez de corrigir silenciosamente.

## ADR-021 — O .blend é a fonte autoritativa; bootstrap congelado; dressing no GLB

- **Status:** aceita (2026-09-15)
- **Contexto:** o P9 bootstrapou o El Colorado a partir de
  `el_colorado_layout.py` + create script, e o README da fonte dizia que o
  .blend era regenerável. O P9.5 (§0/§11/§12) inverte o modelo: modelar
  terreno via números Python derrota o propósito da autoria no Blender.
- **Decisão:** a partir do P9.5, `el_colorado.blend` editado à mão é a fonte
  da verdade (terreno, curvas, estações, empties, dressing). O create script
  é bootstrap histórico: recusa rodar sobre o .blend existente sem
  `-- --force-rebuild`. Exporter e validator leem SOMENTE o estado salvo da
  cena (sem `import el_colorado_layout`); a seleção de export é por
  collection (`EL_COLORADO/{TERRAIN,BLOCKOUT,RESORT_DRESSING}`), o que
  impede estruturalmente que objetos de `REFERENCES` vazem no GLB. Lifts são
  reamostrados pelo exporter (14 m) e assentados no terreno pelo helper
  `seat_el_colorado.py` (clamp 2,5 m, folga ≥ 6 m). Resort dressing
  (redes/cercas/balizas) é geometria simples `DRESS_*` gerada no Blender a
  partir de curvas anotadas e embutida no GLB como visual-only (§34) — o
  collider continua sendo exclusivamente `TERRAIN_GAME` (ADR-019).
- **Consequências:** validação passa a usar query de terreno por triângulo
  (BVH), suportando malha não-uniforme de densidade local; descida mínima de
  pista deixa de ser exigida (§20 — flats permitidos, drop ≥ −20 m); commits
  do .blend passam a carregar arte acumulada (binário), mitigado por validar
  antes de salvar; P10 troca `DRESS_*` por arte final sem tocar gameplay.

## ADR-022 — Eventos discretos: fila drenada pelo primeiro tick consumidor

- **Status:** aceita (2026-09-17, P12.1)
- **Contexto:** um quadro renderizado executa 0..5 ticks com o mesmo
  `InputSnapshot`. Comandos discretos (embarcar lift, alternar velocidade do
  cabo, skip ao topo, salto, skate) eram lidos direto do snapshot corrente em
  cada tick: um quadro multi-tick disparava o mesmo press várias vezes (ex.:
  o toggle de velocidade do cabo alternava duas vezes e voltava ao valor
  original) e um
  quadro com 0 ticks descartava o press antes de qualquer tick consumi-lo.
  Jump/skate já tinham buffer sim-time com dedup por `seq`; os comandos de
  lift não tinham proteção nenhuma.
- **Decisão:** edges continuam nascendo na amostragem (`InputManager`), mas
  `Simulation.applyInput` ENFILEIRA cada edge; o primeiro `step()` posterior
  DRENA a fila — cada evento discreto é entregue a exatamente um tick,
  sobrevive a quadros com 0 ticks e preserva double-taps. Pop/skate mantêm o
  buffer de sim-time (o evento apenas arma o buffer, uma vez); o dedup por
  `seq` (`popPressSeq`/`skatePressSeq`) foi removido como código morto.
  Alternativas descartadas: zerar flags no segundo tick (perde evento em
  ordens distintas de consumo e em quadros 0-tick), edges calculadas na
  simulação (quebraria o stream serializável autocontido — ARCHITECTURE.md).
- **Consequências:** o gameplay discreto fica invariante ao agrupamento
  quadro→ticks (testado com 1:1, [0,2] e [0,1,2,5]); replay/replay futuro
  continuam `seed + inputs[] → estados`; `LiftSystem` não muda de assinatura
  (continua recebendo `LiftInput` booleans por tick).

## ADR-023 — Integridade da corrida: associação explícita largada→chegadas; lift interrompe

- **Status:** aceita (2026-09-17, P12.1)
- **Contexto:** o RunSystem aceitava QUALQUER `run-finish` para qualquer
  corrida (associação implícita por convenção de nomes/ordem); embarcar no
  lift pausava as stats mas mantinha a run RUNNING — a posição de referência
  do integrador de distância ficava pré-embarque, inflando distância/desnível
  no primeiro tick pós-desembarque; e o HUD calculava tempo de corrida como
  `finishTick − startTick` enquanto stats/result usavam ticks rideados
  (definições divergentes). O MOUNTAIN_SYSTEM.md §"Uma run ≠ uma piste" já
  dizia "embarcar cancela a run" — o código divergia do contrato.
- **Decisão:** (1) `RegionDefinition.finishRegionIds` — associação explícita
  run-start → chegadas válidas, obrigatória e validada no construtor do
  RunSystem (lista vazia ou id pendulado = erro de autoria); o pipeline
  Blender ganha `finish_region_ids` (gameplay.json) e o El Colorado de
  referência foi autorado por drena de centerline (tail ≤ 150 m da chegada;
  largadas sem drena clara mantêm todas as chegadas, dívida de autoria de
  mapa descartado). (2) Status `ABORTED`: o primeiro tick com o corpo nas
  mãos do transporte interrompe a run — nunca vira completed/sessão; nova
  corrida parte de uma largada válida pós-desembarque (reset total de
  stats/rota/referência). (3) Tempo de corrida = `elapsedTicks × fixedDt`
  em TODOS os consumidores (HUD, stats, overlay). Alternativa descartada:
  pausar e atualizar a referência no embarque (mantinha ambiguidade de
  "corrida de qual descida" ao desmontar em outra região da montanha).
- **Consequências:** travessia por gate incompatível não conclui corrida (a
  exploração off-piste e multi-pista segue livre — só o gate é seletivo);
  transporte nunca contamina distância/desnível/velocidade máx/tempo;
  `mountainSwap` e o teste de pausa antigo foram atualizados para o novo
  contrato; runs concluídas permanecem imutáveis (garantido por teste).
