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
tick++, elapsedSec += dt
```

Arquivos:

| Arquivo                                        | Papel                                                             |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| `simulation/physics/snowboardMath.ts`          | matemática pura (dot/cross/projeções/decomposição) — 100% testada |
| `simulation/tuning/SnowboardTuning.ts`         | TODAS as constantes e curvas + superfícies + classificação        |
| `simulation/systems/SnowboardPhysicsSystem.ts` | o modelo (steering, edge, orçamento de rotação, fricções, pop)    |
| `simulation/systems/GroundProbeSystem.ts`      | probing + board frame                                             |
| `simulation/systems/GrayboxTrack.ts`           | pista graybox (dados → colliders/meshes)                          |
| `simulation/analysis/JTurnDetector.ts`         | reconhecimento de J-turn na telemetria                            |

Regras: **nenhuma** constante mecânica vive fora de `SnowboardTuning`; **nenhum**
desses valores vive em meshes/Three.js; ADR-010 mantém `friction: 0` nos
colliders (o grip é nosso). Cenários (`graybox-track`, `mechanics.*`) validam
tudo headless com Rapier.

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
