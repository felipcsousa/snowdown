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

Pipeline por tick (antes do `physics.step`), em `SnowboardPhysicsSystem`:

1. **Steering**: `yaw += moveRight · steerRate(2,2 rad/s) · authority · dt`,
   com `authority = (0,25 + 0,75·min(1, speed/2)) · (grounded ? 1 : 0,3)`.
2. **Alinhamento parcial**: se `grounded` **e** `v·N < 0` (indo PARA dentro do
   solo), lerp exponencial `v → v_t` com taxa `alignRate` (10/s). Velocidade
   de saída (pulo, cresting) **não** é tocada — sem isso o pulo morria.
3. **Atrito longitudinal** (neve): `μ_long = 0,05` (`0,9` com freio);
   `Δv = μ·g·cosθ` contra o sinal de `v_long`, sem inverter o sinal.
4. **Lateral grip**: `v_lat ← v_lat·(1 − rateBlend(grip, dt))` com
   `grip = 8/s` (carve), `1,5/s` (freando = skid), `0,2/s` no ar. **É daqui
   que o carve emerge**: girar o yaw com grip alto converte a velocidade para
   a nova direção do board sem comando especial de "curva".
5. **Drag quadrático**: `v ← v·(1 − k·|v|·dt)`, `k = 0,006` (0,55× com tuck).
   Limita a descida de 18° a ~75 km/h.
6. **Pop**: `jumpPressed && grounded → v += U·jumpSpeed (4,5 m/s)`.

A gravidade morro abaixo **emerge** da decomposição: o contato cancela `v_n`
da gravidade e sobra a componente tangencial — nenhum código especial de
"acelerar morro abaixo".

Observáveis derivados (entram no estado → telemetria/overlay):
`skidRatio = |v_lat|/(|v_lat|+|v_long|)`, `turnRadiusEstimate = speed/|yawRate|`
quando girando, `grip = gripRate/latGrip`.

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
| `simulation/systems/SnowboardPhysicsSystem.ts` | o modelo (steering, alinhamento, friction, grip, drag, pop)       |
| `simulation/systems/GroundProbeSystem.ts`      | probing + board frame                                             |
| `simulation/systems/GrayboxTrack.ts`           | pista graybox (dados → colliders/meshes)                          |
| `simulation/config.ts` (`SNOWBOARD`)           | constantes de tuning                                              |

Constantes de tuning (tabela viva em `SNOWBOARD`, config.ts):
`steerRate 2,2` · `alignRate 10` · `longFriction 0,05` · `brakeFriction 0,9` ·
`latGrip 8` · `latGripBrake 1,5` · `airLatGrip 0,2` · `drag 0,006` ·
`jumpSpeed 4,5` · `groundCheckMargin 0,25` · `probeSpread 0,5` ·
`boardAlignRate 12`.

Regras: **nenhuma** dessas constantes vive em meshes/Three.js; ADR-010 mantém
`friction: 0` nos colliders (o grip é nosso). Cenários (`graybox-track`)
validam a descida completa com Rapier headless.

---

## Modelo alvo (P3+ — evolução sobre esta base)

1. **Edge angle** — ângulo do board em relação à neve, derivado da inclinação
   do jogador (roll) e da inclinação do terreno. Hoje: 0 (sem Pro mode).
2. **Edge engagement** — função contínua de edge angle + pressão normal;
   abaixo de um limiar o board desliza (skid), acima ele morde (carve).
   Hoje o grip lateral é constante quando grounded.
3. **Sidecut** — raio de curva pela geometria (hoje: `speed/|yawRate|`
   observado, não imposto).
4. **Pressão** — distribuição longitudinal (nariz/cauda) → engagement, pop.
5. **Snow conditions** — multiplicadores de grip/atrito por condição.

## Determinismo

- A física do Rapier é determinística por binário/versão (não garantimos
  cross-plataforma); a camada de snowboard é determinística por seed.
- Testes de determinismo rodam contra `StubPhysicsWorld` (flat) e contra o
  próprio Rapier (graybox, mesma máquina).
