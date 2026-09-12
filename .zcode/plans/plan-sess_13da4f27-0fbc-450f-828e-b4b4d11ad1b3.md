# P2 — Primeiro snowboarder jogável (graybox, só primitivas)

Sem personagem 3D, sem animação, sem arte. Corpo físico continua a cápsula atual (representação física ≠ visual); o visual passa a ser cápsula (corpo) + caixa fina (board), ambos primitivas.

## 1. Mundo — pista graybox (`simulation/systems/GrayboxTrack.ts`)

Trilha definida como **dados** (`GRAYBOX_TRACK`: waypoints + largura), consumida por simulação (colliders) e render (meshes). Segmentos = cuboides fixos rotacionados com top face passando exatamente pelos waypoints (superfície C0 contínua; quebras de inclinação nos nós são desejáveis para testar o probe). Layout (1u = 1m, descendo para −Z):

| Trecho | Geometria |
|---|---|
| Início suave | 8°, 40 m (y 10 → 4.38) |
| Encosta longa | 18°, 120 m (y 4.38 → −34.6) |
| Plano | 30 m |
| Rampa | +20°, 8 m (lança o jogador) |
| Zona de pouso | 42 m planos (necessária para "pousar") |

`createGrayboxTrack(physics)` vira o `worldSetup` do jogo (cenários continuam com a arena bootstrap). Spawn ~z=−2.

## 2. Ground probing (`GroundProbeSystem`, substitui BoardSensingSystem)

- **3 raycasts paralelos** (−worldUp) do centro do corpo: centro + ±0.5 m ao longo de boardForward. Não dependemos de callbacks de colisão (o probe é autoritativo e antecipa rampas).
- Produz: `grounded` (hit central dentro de margem 0.25 m além da cápsula), `groundPoint`, `groundNormal` (média dos hits, normalizada — suaviza seams), `slopeAngle`, `distanceFromGround` (hit − meia-altura da cápsula).
- Unit-testável com stub no plano; encosta/pista via cenário Rapier.

## 3. Board frame + modelo de física (`SnowboardPhysicsSystem` + `simulation/physics/snowboardMath.ts`)

Matemática pura (testável) + sistema que aplica via `PhysicsWorld`:

- **Frame**: yaw é estado; `F = (sin yaw, 0, −cos yaw)` projetado no plano da superfície; `R = F × N`; `boardUp` = lerp exponencial para `surfaceNormal` quando grounded (taxa ~12/s), congela no ar ("alinhamento parcial ao solo" também redireciona a **velocidade** para o plano da superfície, taxa ~10/s — é isso que faz a transição de inclinações ser suave).
- **Decomposição**: `v_n = (v·N)N`, `v_t = v − v_n`, depois `v_long` (·F) e `v_lat` (·R).
- **Forças por tick** (ordem: shape velocity → `physics.step` (gravidade+contato) → readback → probe): gravidade fica no Rapier; nossa camada aplica μ_long ≈ 0.05 (snow friction), **lateral grip** ~8/s (decai `v_lat` — é o que faz curvas "morderem"; carve emerge), drag quadrático k≈0.006 (v máx ~75 km/h na encosta), brake multiplica atrito longitudinal e reduz grip (skid), pulo = impulso ao longo de `boardUp` (Space, já mapeado), steering A/D gira yaw com autoridade ∝ velocidade (reduzida no ar).
- **Pouso**: a transição ar→solo realinha a velocidade ao novo plano (v_n some ao longo de ~0.1 s), sem teleporte.
- Observáveis de graça: `skidRatio = |v_lat|/(|v_lat|+|v_long|)`, `turnRadiusEstimate = speed/|yawRate|`, `grip` = grip atual normalizado — alimentam telemetria/overlay. `edgeAngle` continua 0 (sem Pro mode).
- PlayerState ganha `groundPoint`, `distanceFromGround`, `boardUp`.
- Delete: `PlayerMovementSystem.ts`, `BoardSensingSystem.ts` (substituídos; registrado em DECISIONS).

## 4. Render (primitivas)

- `SnowboarderAvatar`: cápsula (corpo) + BoxGeometry fina 1.5×0.04×0.28 m (board), orientados por base ortonormal (R, U, −F); banking visual leve com steering. Substitui PlayerAvatar.
- `SceneManager`: remove plano/grid infinitos; recebe os segmentos da pista como dados e cria boxes cinza (duas tonalidades alternadas só para leitura da graybox). Sombras mantidas.
- `ChaseCamera`: offset girado pelo yaw suavizado do board (segue as curvas), mesma suavização exponencial.
- `GameApp`: usa `createGrayboxTestTrack`, linhas novas no overlay (ground point, distância ao solo, board up, heading). Gizmos atuais já mostram normal/velocidade/forward/lateral.

## 5. Cenários e testes

- Novo cenário `graybox-track` (Rapier): desce a pista inteira (~1500 ticks); asserts: y desce ~45 m, velocidade máx > 10 m/s, airtime > 0.4 s na rampa, `grounded` true ao final (pousou), determinismo rodando 2× com steering pseudo-aleatório seeded.
- `snowboardMath.test.ts`: projeção no plano, decomposição de velocidade, ROtação de yaw.
- Atualizar `Simulation.test.ts` à nova semântica: A/D agora gira (yaw muda), não desliza lateralmente; jump/pouso/determinismo continuam.
- Critério mantido: simulação roda headless (stub ou Rapier), sem DOM/Three.

## 6. Docs (critério de aceitação)

- **PHYSICS.md**: seção "Modelo rudimentar do snowboard (P2)" documentando (a) como o ground detection funciona, (b) como o board frame é calculado, (c) como a velocidade é decomposta, (d) onde a física customizada é aplicada (ordem por tick + arquivos + tabela de constantes de tuning).
- DECISIONS: ADR-011 (corpo dinâmico com rotação travada + velocity shaping por tick; por que raycasts e não callbacks).
- PROGRESS (P2 parcial), README (controles: A/D steer, Space pop, Shift freio).

## Verificação

typecheck + 70+ testes + lint + build; validação no navegador (descer a pista, curvar, saltar da rampa, pousar; overlay F3 e gizmos F4 conferindo normal/velocidade/heading). Commit ao final.