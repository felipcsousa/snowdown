# P2.5 — Qualidade mecânica: carve/skid legíveis e distinguíveis

Reescrita do modelo de `SnowboardPhysicsSystem` de "damping lateral fixo" para **demanda vs. grip**: a rotação da velocidade segue o board enquanto houver grip disponível; o que exceder o grip vira slip/skid — carve, skid, brake, edge excessiva e perda de grip tornam-se **regimes emergentes** do mesmo modelo, cada um com assinatura numérica distinta.

## 1. `SnowboardTuning` centralizado (`simulation/tuning/SnowboardTuning.ts`)

Zero constantes nos sistemas. Constantes + curvas puras testadas:

```
availableLateralGrip = baseLateralGrip (13 m/s²)
  × edgeGripFactor(θ)      # 0° → 0; pico 1.0 em ~42°; wash-out → 0.55 em 75° (excessive edge)
  × slipGripFactor(slip)   # 1.0 até 8°; libera até 0.2 em 45° (carve→skid transition)
  × speedGripFactor(v)     # morde a partir de 0.4 m/s, cheio em 4; leve queda > 22 m/s
  × pressureGripFactor(p)  # 0.55..1 conforme carga do edge (força lateral cresce no carve)
  × surface.gripMultiplier # packed 1.0 | ice 0.42 | powder 0.68 (+ kineticFriction)
```

Superfícies como dados (`SURFACES.packed/ice/powder`). `classifyEdgeState()` → AIRBORNE / GLIDE / CLEAN CARVE / PARTIAL SKID / FULL SKID com tone (good/warn/bad/info).

## 2. Estado explícito do board (`BoardState` v2)

`edgeSide` (none/heel/toe), `edgeAngleDeg` (assinado, alvo = steer×60°, resposta 6/s; brake libera), `edgePressure` (0..1, suavizado), `grip` (0..1 = a_max/base), `skidRatio`, `turnRadius` (= v²/a aplicada), `boardHeadingDeg`, `velocityHeadingDeg`, `slipAngleDeg` (wrap de heading−boardHeading).

## 3. Modelo mecânico (reescrita do SnowboardPhysicsSystem)

Por tick: steering → yaw → edge → frame → alinhamento para-dentro (mantido) → **rotação da velocidade**:

```
θ_v = sign(Δyaw) · min(|Δyaw|, a_max·dt/v)     # orçamento de rotação do grip
skidRatio = 1 − θ_v/Δyaw                        # rotação não atendida = slip que cresce
```

- **Carve limpo**: orçamento ≥ Δyaw → velocidade segue o board (slip ~0, raio = v/ω, perda = glide+drag apenas, pressão do edge cresce → grip cresce).
- **Skid**: demanda excede grip → slip cresce exatamente pelo não-atendido; scrub cinético `μ_kin·g_n` (da superfície) escala com o slip → energia perdida. Skid controlado = ferramenta válida (frear derrapando).
- **Slip angle** alimenta `slipGripFactor` — o edge literalmente solta quando a derrapagem passa do break.
- **Brake** = plow `μ 0.3` no vLong (atrito de contato de neve, físico) + liberação do edge → frear com steering vira skid real. **Nenhum multiplicador de velocidade em lugar nenhum.**
- **Edge excessiva** e **gelo** reduzem a_max pela mesma composição — perda de grip é regime, não caso especial.
- **J-turn**: emergente (steer moderado sustentado carveia morro acima e a gravidade freia). Sem comando; apenas `analysis/JTurnDetector.ts` sobre a telemetria (corrida de heading mesmo-sinal ≥ 70°, grounded, perfil de velocidade).
- Telemetria **v2**: + `slipAngleDeg`, `grip`, `boardHeadingDeg` (versão registrada no DECISIONS).

## 4. Cenários automatizados (Rapier, tuning injetável via `runScenario`)

- **straight**: 15° plano neutro — v(t=1/5/10) em bandas analíticas (drag+glide) e monotônicas.
- **carve**: plano, v₀=10, steer 0.3 — slip < 12°, skidRatio médio < 0.25, raio 8–40 m, perda de velocidade baixa (≈ glide+drag).
- **skid**: mesmo carve com `ice` (perda de grip) e/ou brake+steer — slip > 20°, desaceleração ≥ 2 m/s², skidRatio alto; comparação numérica direta carve vs skid.
- **j-turn**: scriptado (reto 1,5 s → steer 0.45 sustentado) na encosta 18° — detector encontra ≥ 90° de mudança de heading grounded com perda de velocidade apontando morro acima.
- Testes unitários das curvas (edge/slip/speed/pressure monotônicos) e do detector (amostras sintéticas).

## 5. HUD (critério de aceitação)

`DebugRow` ganha `tone` (cor). Overlay ganha **EDGE STATE** colorido (CLEAN CARVE verde / PARTIAL SKID amarelo / FULL SKID vermelho / GLIDE / AIRBORNE) + SLIP, EDGE PRESSURE, GRIP, VEL HEAD; HUD simples ganha a linha EDGE. Lean visual passa a seguir o edgeAngle (não o input cru).

## 6. Integração

`SimulationOptions.tuning` e `runScenario(..., { tuning })` (defaults = DEFAULT_TUNING); `GroundProbeSystem` consome tuning (probe/boardAlign); `config.ts` perde `SNOWBOARD`; `Simulation.test` atualizado (curvas, campos novos).

## 7. Docs e verificação

PHYSICS.md (seção mecânica reescrita: composição do grip, orçamento de rotação, slip, brake), DECISIONS ADR-012, PROGRESS, README. Depois: typecheck + ~85 testes + lint + build; **ajuste fino das constantes usando os números medidos pelos cenários** (os testes fixam as classificações); validação no navegador (HUD mostra os três regimes ao vivo); commit.
