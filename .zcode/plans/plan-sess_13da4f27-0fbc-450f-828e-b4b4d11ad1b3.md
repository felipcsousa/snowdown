# P3.5 — Percepção de movimento (100% render, física intocada)

Tudo vive na camada de render/presentação; a simulação continua exatamente igual.

## 1. `render/cameras/cameraTuning.ts` — curvas centralizadas (espírito ADR-012 para visual)

- `fovCurveKmh(kmh)`: keypoints do enunciado — 0→65°, 40→68°, 80→74°, 120→80° (smoothstep por segmentos, clamp nas pontas).
- `rollTargetDeg(edgeAngle, grounded)`: ganho 0,1°/° com clamp ±5° (horizonte sempre legível; 30% no ar).
- `windGain(kmh)` quadrático até 0,55 @130 km/h; `speedLinesIntensity(kmh)` 0 abaixo de 85, 1 @125.
- `springStep()` (Euler semi-implícito, rigidez/damping explícitos) + constantes da câmera.

## 2. `ChaseCamera` (reescrita)

Entradas por frame (estado da simulação que o Renderer já tem): position, velocity, yaw, grounded, airtime, groundPoint, edgeAngle.

- **Spring-damper** na posição da câmera (horizontal rígido 55, vertical macio 22 — "vertical smoothing"), criticamente amortecido.
- **Direção de perseguição**: blend yaw do board ↔ heading da velocidade (peso 0,65 acima de 12 m/s) — em alta velocidade a câmera confia na direção do movimento; em baixa, no board.
- **Look-ahead**: alvo do olhar = player + velocidade horizontal × 0,35 s (clamp 7 m).
- **Antecipação de pouso**: no ar (airtime > 0,25 s), o alvo do olhar puxa suavemente para o ponto de pouso projetado (peso até 0,55, +2,5 m para baixo) — sem snapping, tudo passa pelo spring do look.
- **Collision avoidance**: probe injetada (raycast do `PhysicsWorld` via GameApp, excluindo o corpo) ao longo de player→câmera; no hit, aproxima a câmera para 90% da distância livre + clearance mínimo sobre o groundPoint.
- **Roll**: pós-`lookAt`, `camera.rotateZ` com o roll suavizado (nunca > 5°).
- **FOV dinâmico**: `camera.fov` da curva, suavizado a 2,5/s.
- **Shake/dip de impacto**: amplitude decai exp; dip vertical com mola própria. Intensidades ∝ velocidade vertical do impacto (dados, não aleatório).

## 3. Feedback (tudo com intensidade ∝ dados + toggle)

- `render/feedback/FeedbackSettings.ts`: settings + `detectImpact(prev, curr)` puro (transição ar→solo com airtime > 0,12 s → intensidade = |vy| pré-contato).
- `WindAudio.ts` (placeholder WebAudio): ruído branco em loop + lowpass; ganho e cutoff ∝ `windGain(kmh)`; "thump" no impacto. Criado na escolha de modo (user gesture). 
- `SpeedLines.ts`: canvas 2D overlay, streaks radiais com opacidade ∝ `speedLinesIntensity(kmh)` (só > 85 km/h).
- Toggles em `DebugControls`: **F6** vento · **F7** shake · **F8** speed lines · **F10** landing impulse (defaults: ligados).

## 4. Fiação

- `Simulation`: getter `playerBody` (para a probe excluir o corpo do raycast).
- `Renderer`: aceita `collisionProbe` injetada; monta o `CameraFrameInput` do estado atual; expõe `cameraInfo` (fov/roll) para o overlay.
- `GameApp`: detecta impactos entre `previousState`/`state`, alimenta wind/shake/dip/speed lines; linhas novas no overlay: **CAM** (fov, roll) e **FEEDBACK** (on/off de cada).

## 5. Testes

`cameraTuning.test.ts`: FOV exata nos 4 keypoints + monotônica + clamp; roll clampado; wind/speedlines monotônicos e limitados; `springStep` converge. `feedback.test.ts`: `detectImpact` com cenário `landing` (Rapier headless) produz impacto ≥ limiar e ar→solo não gera falso positivo.

## 6. Docs + capturas

ADR-014 (percepção render-only, dados-driven, desligável), seção em GAMEPLAY, PROGRESS. **Critério**: capturas no navegador em ~30/60/90 km/h (screenshot + linha CAM com fov/roll/wind distintos por faixa) via playwright aguardando o HUD atingir cada faixa.

## 7. Verificação

typecheck + suite (~108 testes) + lint + build; validação ao vivo; commit.
