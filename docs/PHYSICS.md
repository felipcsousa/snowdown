# Física

## Divisão de responsabilidades

| Pertence ao Rapier (via `PhysicsWorld`) | Pertence à nossa camada                          |
| --------------------------------------- | ------------------------------------------------ |
| gravidade                               | ground probing (raycasts autoritativos)          |
| rigid bodies, integração                | board frame (forward/right/up)                   |
| collision detection                     | decomposição de velocidade                       |
| contatos (resolução de penetração)      | friction longitudinal, lateral grip (carve/skid) |
| spatial queries (raycast etc.)          | drag, alinhamento ao solo, pop, steering         |
| movimento no ar (balístico)             | snow conditions (futuro)                         |

Objetivo declarado: **comportamento compreensível + habilidade +
previsibilidade + sensação física convincente** — não simulação científica
perfeita.

---

# Modelo rudimentar do snowboard (P2) — implementado

## 1. Como o ground detection funciona

`GroundProbeSystem` (`src/simulation/systems/GroundProbeSystem.ts`), executado
**depois** da integração do Rapier em cada tick. Não usamos callbacks de
colisão: o probe por raycast é autoritativo, antecipa rampas e funciona
mesmo sem contato resolvido naquele tick.

- **3 raycasts paralelos** ao longo de `−worldUp`, a partir do centro do corpo:
  um central e dois deslocados ±`probeSpread` (0,5 m) ao longo de
  `yawToForward(yaw)` (antes do board virar).
- `maxDist = PLAYER_HALF_EXTENT (0,8 m) + groundCheckMargin (0,25 m)`.
- **Central** define: `grounded`, `groundPoint` (projeção vertical do centro na
  superfície), `distanceFromGround = hit − 0,8 m` (0 quando em contato; ∞ no
  ar).
- **groundNormal** = média das normais dos hits (normalizada) — suaviza a
  emenda entre segmentos da pista (quebras C1).
- **slopeAngle** = `acos(N·worldUp)` em graus.
- `airtimeSec` acumula `dt` sem hit central e zera ao tocar.
- Excluir o próprio corpo: `raycast(..., exclude: playerHandle)`.
- Margem de 0,25 m funciona como "coyote ground": evita flicker de `grounded`
  em emendas e micro-crestes.

Limitações conscientes: ray vertical subestima a distância em encostas
~`1/cos(θ)` (coberto pela margem até ~30°); transições muito abruptas podem
pegar só 1 dos 3 rays (a média degrada para a normal local — aceitável).

## 2. Como o board frame é calculado

Estado persistente: `yaw` (radianos, 0 = −Z, positivo = virando à direita).

- `F₀ = yawToForward(yaw) = (sin yaw, 0, −cos yaw)`
- **boardForward** `F = normalize(F₀ − (F₀·N)N)` — projetado no plano da
  superfície (`forwardOnSurface`); com fallback para `F₀` se degenerar.
- **boardLateral (right)** `R = normalize(F × N)` (`lateralFromForwardNormal`).
- **boardUp** `U`: lerp exponencial para `N` com taxa `boardAlignRate`
  (12/s) quando grounded; **congela no ar** (o board mantém a atitude do
  último contato — é o que dá leitura visual de rolloffs).
- Ortonormalidade: `|R × U|` é a base usada pelo visual (Z local = −F).

## 3. Como a velocidade é decomposta

`decomposeVelocity(v, N, F, R)` (`src/simulation/physics/snowboardMath.ts`):

```
v_n  = (v·N)N              # normal: para dentro/fora da neve
v_t  = v − v_n             # tangente (no plano)
v_long = (v_t·F)F          # longitudinal: ao longo do board (glide)
v_lat  = v_t − v_long      # lateral: atravessando o board (o que o grip combate)
```

### 3.1 Estado explícito do board (`BoardState`, P2.5)

`edgeSide` (none/heel/toe) · `edgeAngleDeg` (assinado; alvo = steer×60°,
resposta 6/s; **brake libera o edge**) · `edgePressure` (0..1, carga suavizada
do edge) · `grip` (0..1 = a_max/base) · `skidRatio` (0..1) · `turnRadius`
(v²/a aplicada) · `boardHeadingDeg` (= yaw) · `velocityHeadingDeg`
(atan2(vx, −vz)) · `slipAngleDeg` (wrap de velocity − board).

### 3.2 Composição do grip (`SnowboardTuning` — ADR-012, zero constantes soltas)

```
availableLateralGrip = baseLateralGrip (13 m/s²)
  × edgeGripFactor(θ)      # mordida rápida 1,5°→12°, platô, wash-out 46°→75° (0,55)
  × slipGripFactor(slip)   # 1.0 até 8°; libera até 0,2 em 45° (edge solta ao derrapar)
  × speedGripFactor(v)     # 0,4→4 m/s morde; leve queda após 22 m/s
  × pressureGripFactor(p)  # 0,55..1 conforme edgePressure (força lateral cresce)
  × surface.gripMultiplier # packed 1,0 · ice 0,42 · powder 0,68
```

Curvas são `smoothstep01` puros, testados um a um; superfícies são dados
(`SURFACES`), não ifs.

### 3.3 O loop mecânico: demanda vs. grip (carve/skid emergem)

Pipeline por tick em `SnowboardPhysicsSystem` (antes do `physics.step`):

1. **Steering → yaw**: `yawRate = steer · 2,4 rad/s · yawSpeedFactor(v) ·
(grounded ? 1 : 0,35)`.
2. **Alinhamento parcial**: só a componente PARA DENTRO do plano é
   realinhada (`alignRate` 10/s); velocidade de saída (pulo, cresting) passa
   intacta.
3. **Orçamento de rotação** (o coração do modelo):
   `θ_v = min(|Δyaw|, a_max·dt/|v_t|)` — a velocidade tangencial gira
   exatamente o que o grip pagar (Rodrigues ao redor de N). O não-pago é o
   **skid**: `skidRatio = 1 − θ_v/|Δyaw|`, e o slip cresce tick a tick por
   esse resíduo.
   - **Clean carve**: orçamento sobra → velocidade segue o board (slip ~0,
     raio = v/ω, sobra de grip mata v_lat residual).
   - **Partial/Full skid**: demanda excede grip → slip cresce,
     `slipGripFactor` solta o edge (feedback), e o **scrub cinético**
     `μ_kin(superfície)·g_n` (escalonado pelo slip acima do break) esfola
     energia longitudinal — derrapar custa velocidade.
4. **Longitudinal por contato de neve** (nunca multiplicador de velocidade):
   glide `μ 0,035`; **brake = plow `μ 0,30`** com base plana + edge liberado
   — frear com steering vira skid de verdade (plow + scrub), não "velocity ×= 0,9".
5. **Drag quadrático** `k 0,006` (0,55× com tuck) · **Pop** `v += U·4,5`
   (jumpPressed && grounded).

A gravidade morro abaixo **emerge** (contato cancela v_n da gravidade).
Apontar morro acima desacelera **naturalmente** — é assim que o J-turn existe
sem comando: steer moderado sustentado carveia atravessado → morro acima, e a
gravidade + scrub fazem o resto. `JTurnDetector` apenas reconhece o padrão na
telemetria (corrida de heading mesmo-sinal ≥ limiar, grounded, com perda de
velocidade no fim).

Regimes (HUD, `classifyEdgeState`): AIRBORNE · GLIDE · **CLEAN CARVE**
(skid < 0,2) · **PARTIAL SKID** (0,2–0,65) · **FULL SKID** (> 0,65).

### 3.4 Medidas de referência (cenários headless, Rapier)

| Cenário                            | Medidas                                                           |
| ---------------------------------- | ----------------------------------------------------------------- |
| straight (15°)                     | v(1s)≈2,1 · v(5s)≈9,9 · v(10s)≈15,5 m/s; slip < 4°                |
| carve (v₀=10, steer 0,18)          | slip < 12°, skid médio < 0,25, raio ≈ 20–25 m, perda ≈ glide+drag |
| skid (mesmo carve no gelo)         | skid/slip muito maiores; perda > packed + 0,5 m/s                 |
| brake+steer (v₀=12)                | slip > 40°, 12 → <4 m/s em 4 s (plow + scrub ≥ 2 m/s²)            |
| j-turn (steer 0,45 na encosta 18°) | arco ≥ 90° grounded, v cai do pico apontando morro acima          |

## 4. Onde a física customizada é aplicada

Ordem por tick dentro de `Simulation.step()` (60 Hz fixos):

```
copyState(prev ← curr)
SnowboardPhysicsSystem.update(input, dt, player)   # molda a velocidade (setLinvel)
physics.step(dt)                                    # Rapier: gravidade + contatos
readback posição/velocidade
GroundProbeSystem.sense(position, dt, player)       # grounded, normal, frame, airtime
SurfaceFollowSystem.retain(prev, curr, dt)          # P8: retenção de contato (só RIDING)
RiderConditionSystem.update(prev, curr, dt)         # P8: FSM RIDING→FALLEN→RECOVERING
tick++, elapsedSec += dt
sistemas de montanha (piste/run/lift)               # RunStats observa a FSM
```

Arquivos:

| Arquivo                                        | Papel                                                             |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| `simulation/physics/snowboardMath.ts`          | matemática pura (dot/cross/projeções/decomposição) — 100% testada |
| `simulation/tuning/SnowboardTuning.ts`         | TODAS as constantes e curvas + superfícies + classificação        |
| `simulation/systems/SnowboardPhysicsSystem.ts` | o modelo (steering, edge, orçamento de rotação, fricções, pop)    |
| `simulation/systems/GroundProbeSystem.ts`      | probing + board frame + roughness (canal de sensação)             |
| `simulation/systems/SurfaceFollowSystem.ts`    | P8: retenção conservadora de contato sobre rolos                  |
| `simulation/systems/RiderConditionSystem.ts`   | P8: FSM de condição do rider + gatilhos de queda                  |
| `simulation/systems/GrayboxTrack.ts`           | pista graybox (dados → colliders/meshes)                          |
| `simulation/analysis/JTurnDetector.ts`         | reconhecimento de J-turn na telemetria                            |

Regras: **nenhuma** constante mecânica vive fora de `SnowboardTuning`; **nenhum**
desses valores vive em meshes/Three.js; ADR-010 mantém `friction: 0` nos
colliders (o grip é nosso). Cenários (`graybox-track`, `mechanics.*`) validam
tudo headless com Rapier.

---

## P8 — Rideability: separação de conceitos de terreno

Três conceitos separados — só o terceiro gera artime de propósito:

1. **Macro terreno**: colisão/trajectory de verdade. Pistas groomed suaves
   (perfil PAVA monotônico + doglegs da linha arredondados na graybox);
   off-piste pode ter features legíveis (bacia, headwall) sem ruído
   colisor aleatório de metros.
2. **Rugosidade de superfície**: canal SÓ de sensação — o probe mede o
   residual de altura de uma cruz de 4 raycasts extras (raio
   `roughnessSampleRadius` 2 m) contra o plano de contato e suaviza em
   `player.surfaceRoughness` (0..1). Efeito: perde até `roughGripLoss`
   (15%) de grip lateral e soma `roughFrictionAdd` (0,05) no μ
   longitudinal. **Nunca toca colisão — não lança.**
3. **Features explícitas de salto**: kicker do black (`bakeKicker`) e futuros
   park features — artime intencional, intactos.

### Surface follow (retenção de contato)

`SurfaceFollowSystem`, depois do probe, só com transporte RIDING. Gatilho
(todos obrigatórios): tick anterior grounded · probe acabou de perder o
chão · hit de raio extra com clearance ≤ `surfaceFollowClearance` (0,45 m) ·
**velocidade no NORMAL do contato ≤ `surfaceFollowMaxRiseMs` (2,2 m/s)**.
Efeito: snapping do corpo de volta à neve + remoção da componente normal de
saída + `grounded/airtimeSec` atualizados.

- O limiar é medido **no normal do contato** — em encosta íngreme um lançado
  real ainda tem `vy` mundial fortemente negativo; só a componente normal
  distingue decolagem de terreno-follow.
- O limiar 2,2 absorve os micro-impulsos das emendas do trimesh (a sonda só
  perde o contato depois de atravessar a margem de 0,25 m, já com −0,8 de
  perda).
- **Pop e lip de kicker nunca são absorvidos**: pop sai com 4,5·boardUp no
  normal; o lip de kicker deixa ≥ ~2,6 no normal em qualquer velocidade que
  produza voo real. E uma vez no ar (`prev.grounded = false`) o sistema é
  inerte.
- Resultado: RunSystem vê `grounded` nos ticks retidos → rolos não acumulam
  airtime nem disparam queda.

### Rider condition (FSM de queda)

`RiderCondition = 'RIDING' | 'FALLEN' | 'RECOVERING'` em `PlayerState`
(`condition`, `conditionSec`, `controlAuthority`). FSM por tick, determinística:

- **RIDING → FALLEN** (`evaluateFallTriggers`, função pura extensível):
  - _Hard landing_: `!prev.grounded && curr.grounded` com
    **`−(prev.velocity · curr.groundNormal) ≥ fallImpactMs (8,5)`**. O sinal
    é a velocidade do ÚLTIMO tick no ar — ANTES da resolução de contato
    deste tick (o detector antigo lia `curr.velocity.y` pós-contato e
    perdia o impacto). Projeção no normal mantém pousos íngremes casados
    com velocidade macios (o kicker continua pousável) e quedas planas duras.
  - _Edge catch / skid instável_: grounded, `speed ≥ 11`, `|slip| ≥ 40°`
    (passado o release do grip), `skidRatio ≥ 0,85`, sustentado ≥ 0,25 s.
- **FALLEN → RECOVERING** após `fallDownSec` (0,9 s) · **RECOVERING → RIDING**
  após `fallRecoverSec` (1,2 s), com `controlAuthority` rampeando 0→1
  (smoothstep) — devolução suave de controle.
- Efeitos na física (escalados por `controlAuthority`): edge target, yawRate
  e `aMax` → 0 quando FALLEN (o board libera, a velocidade desliza), μ
  longitudinal ganha `fallSlideFriction (0,12)·(1 − authority)` (a queda
  desacelera), pop exige autoridade plena. No render, o banking é
  multiplicado pela autoridade (board achata na neve — sem ragdoll).
- **RunStats.falls observa a transição** (`curr FALLEN && prev ≠ FALLEN`,
  uma única vez, em `RunSystem`) — não detecta nada por conta própria.
- Embarque no lift reseta a condição (o transporte domina o corpo);
  surface follow e FSM só rodam com transporte RIDING.

### Skating (propulsão em trechos planos)

Ação replayável `skate/skatePressed` no `InputSnapshot` (teclado **V**,
gamepad **RB**), passando por intent/resolver como os demais. Em
`SnowboardPhysicsSystem`, um impulso — **propulsão, nunca velocity set** —
quando TUDO vale: grounded · condição RIDING · cooldown ≤ 0 ·
`speed ≤ skateMaxSpeedMs (8)` · `slopeAngleDeg ≤ skateMaxSlopeDeg (4)`:

```
v += boardForward · skateImpulseMs (2,0) · (1 − v/8) · (1 − 0,7·slope/4)
player.skateCooldownSec = skateCooldownSec (0,7 s)
```

- `boardForward` é projetado no plano da superfície → subir rampas suaves é
  possível porém lento (o fator de inclinação corta 70% da mordida a 4°, e
  acima de 4° o skate desliga).
- A efetividade cai linearmente com a velocidade →Zero em 8 m/s: repetidos
  empurrões atravessam o plano (~40–60 m), e descendo rápido não compra nada.
- "Fora do lift" é de graça: a física do board só roda com transporte RIDING.

---

## Modelo alvo (P3+ — evolução sobre esta base)

1. **Edge angle por input do jogador** (Pro mode) — hoje o edge vem do
   steering (Simple); a estrutura já expõe edgeAngle/pressão/grip.
2. **Pressão** — distribuição longitudinal (nariz/cauda) → engagement, pop
   por pressão acumulada.
3. **Sidecut** — raio pela geometria (hoje: resultado v/ω observável).
4. **Snow conditions dinâmicas** — superfícies já são dados; falta variação
   espacial na pista.
5. **Trail/spray** reagindo a skid (skidRatio/slip já saem no estado).

## Determinismo

- A física do Rapier é determinística por binário/versão (não garantimos
  cross-plataforma); a camada de snowboard é determinística por seed.
- Testes de determinismo rodam contra `StubPhysicsWorld` (flat) e contra o
  próprio Rapier (graybox, mesma máquina).
