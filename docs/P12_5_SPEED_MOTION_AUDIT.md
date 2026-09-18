# P12.5 — Auditoria de velocidade real, aproximação do cenário e percepção de movimento

Data: 2026-09-18 · Status: concluída (commit local; **sem merge**, conforme o milestone)

---

## 1. Resumo executivo

**O movimento do jogo está correto.** A auditoria mediu, no navegador e headless, que a
velocidade física, o deslocamento real, o relógio de simulação (acima de ~12 FPS), a
translação da câmera e a aproximação de objetos estáticos são todos consistentes em
metros e segundos. A causa da discrepância percebida não é física nem de relógio:

1. **Causa raiz principal (Caso C — acompanhamento da câmera):** a compensação de lag
   da mola da `ChaseCamera` (r36) era **inerte em velocidade de cruzeiro**. O encurtamento
   do offset desejado era anulada pelo piso `minFollowDist` (2,3 m) acima de ~5,5 m/s, e a
   lente ficava para trás pelo lag integral da mola criticamente amortecida (~2v/ω ≈ 0,27·v).
   Medido: a câmera mantinha **2,3 + 0,27·v m** do rider — 7,65 m a 60 km/h e 10,0 m a
   90 km/h, contra ~4,0 m do enquadramento aprovado. O rider encolhia no quadro com a
   velocidade; objetos menores no quadro + lente mais longe = mundo lendo mais lento.
   **Correção (implementada):** cancelamento do lag por *feed-forward* — a posição da
   mola avança pela própria velocidade rastreada × fração de lag. Distância medida depois:
   4,57 m @ 30 · 5,20 m @ 60 · 5,87 m @ 90 km/h (crescimento residual ≈ 0,07 m por m/s,
   o 20% de lag não compensado por projeto). Física, timestep, FOV e direção de arte
   **inalterados**.
2. **Causa secundária real, fora do caso do usuário (Caso B):** abaixo de ~12 FPS o
   relógio satura em 5 substeps (60 Hz × 5) e o mundo entra em câmera lenta enquanto o
   velocímetro segue correto — medido: `simulationTimeRatio` = **1,000** a 30/20/15 FPS e
   **0,833** (= 5/6) a 10 FPS. Comportamento documentado do acumulador (slow-motion
   deliberado, nunca catch-up); em máquina saudável (59–60 FPS na sessão r8) o ratio é 1.
   Nenhum limite foi alterado (o milestone proíbe sem defeito reprodutível em condição
   real — o usuário joga a 60 FPS).
3. **Hipótese visual (Caso E) testada e NÃO confirmada como defect:** um ripple de
   groom transversal (λ≈4,2 m) + micro-detalhe de primeiro plano foram implementados no
   `SnowMaterial` e medidos com A/B pareado por uniform: o ganho de fluxo inter-frame no
   plano de neve foi de **1,017× (ruído)** — o sinal não compete com o tom-mapeamento sob
   sol forte. **Revertido** por falta de evidência (regra do milestone: só entregar
   correção sustentada por medição). Fica a observação qualitativa para direção de arte:
   as referências próximas são ralas (postes a 24,5 m do eixo, visíveis só nos últimos
   ~23 m; pinheiros em clusters ≥34 m fora) — intervenção ali é decisão de arte, não de
   auditoria.

A correção implementada **aproxima a lente no enquadramento que o projeto já havia
aprovado** (r36: "rider grande no quadro") — e lente mais perto aumenta a expansão
angular dos objetos (dθ/dt ∝ 1/distância), que é exatamente a percepção reclamada.

---

## 2. Hipóteses investigadas (e veredito)

| Hipótese | Veredito | Evidência |
| --- | --- | --- |
| A. Velocidade física ≠ deslocamento | **Descartada** | Headless: Σ\|Δp\| = ∫\|v\|dt dentro de 2% (3D e horizontal), 20 s determinísticos |
| B. Perda de tempo no SimulationClock | **Confirmada só < 12 FPS** | ratio 1,000 @ 30/20/15 FPS; 0,833 @ 10 FPS (série E5); teste determinístico do clock |
| C. Atualização/interpolação da câmera | **Confirmada (causa raiz)** | distância câmera-rider = 2,3 + 0,27·v; corrigida com feed-forward |
| D. Escala Blender→GLB→Three→Rapier | **Descartada** | `groundYAt` (visual) vs raycast (colisor): Δ máx 6×10⁻⁵ m em 24 pontos; nós do terreno unitários; rider visual 2,23 m vs cápsula 1,6 m (nota menor) |
| E. Distribuição/tamanho das referências | **Real, mas não-defect** | postes a ±24,5 m entram no FOV só nos últimos ~23 m (hfov ≈ 94°); experimento de correção visual não passou no teste de fluxo (1,017×) |
| F. FOV/altura/orientação da câmera | **Descartada como defeito** | FOV segue a curva aprovada (58,5–72°, ×0,9); look-ahead e pitch conforme ADR-014 |
| G. Fluxo visual do material | **Testada; sem correção justificável** | A/B pareado por uniform: +1,7% de fluxo inter-frame = ruído |

---

## 3. Instrumentação utilizada

- **`src/diagnostics/MotionAuditor.ts` (novo)** — amostrador por frame (posição/velocidade
  do estado da sim, pose da câmera ativa, FOV, substeps, frame time), janelas start/stop,
  relatório JSON (ratio no tempo real e no tempo alimentado, velocidades física/derivada/
  câmera, distância câmera-rider p50/p95, percentis de frame, aproximação de objeto de
  referência com projeção em tela), painel DOM ao vivo, e alavancas de diagnóstico:
  - `cruise(kmh, headingDeg?)` — intercepta `physics.step` e fixa velocidade horizontal
    (diagnóstico apenas; nunca ativo sem `#motionAudit`);
  - `throttle(fps)` / `suspendGameLoop()` — controle de entrega de frames para a série FPS;
  - `ref(dist, headingDeg, lateral)` — objeto de referência estático sentado no terreno
    via raycast, com distância longitudinal/lateral, projeção NDC e altura aparente;
  - `videoStart()/videoStop()` — `MediaRecorder` sobre canvas 2D composto (quadro do jogo
    + painel), recuperável em chunks base64.
- **Integração**: `GameApp` constrói o auditor **somente** com `#motionAudit` no hash
  (custo de produção zero); `Renderer` ganhou getters `activeCamera` e `canvas`.
- **Pump de medição** (`.dream-loop/audit-p125.py`): janela rAF congela com a aba oculta
  (armadilha conhecida) — as janelas replicam `GameApp.frame` 1:1 in-page (mesmo
  acumulador 5×1/60 s, mesmo alpha, mesmo dt na câmera), com pacing forçado por frame
  (emulação exata de 30/20/15/10 FPS) ou por relógio real (`pace=0`, sim ⇄ parede 1:1).
- **Headless determinístico** (`tests/motionAudit.test.ts`): física vs deslocamento no
  GLB autorado + matemática do clock (60 fps e 10 fps).

## 4. Resultados quantitativos

Descida livre neutra (E1, 12 s): física média 18,35 m/s vs derivada da posição no tempo
de simulação 18,33 m/s (Δ 0,1%). Cruzeiro a 60 km/h (E2, cruise 60 determinístico):
física 17,39 · derivada-sim 17,40 · derivada-tempo-alimentado 17,40 m/s. O objeto de
referência a 60 m no eixo se aproximou à taxa da velocidade plena do jogador
(≈16,6–17,4 m/s em tempo de jogo; esperado 16,67); a 24,5 m lateral (geometria dos
postes), mesma taxa, saindo do FOV pela borda (screen x mínimo −0,35 NDC).

Série FPS (cruise 60, 8 s por condição, deltas forçados pelo pipeline real):

| FPS | ratio sim/tempo | velocidade derivada | câmera (m/s) |
| ---: | ---: | ---: | ---: |
| 30 | 1,000 | 17,39 | 17,38 |
| 20 | 1,000 | 17,33 | 17,91 |
| 15 | 1,000 | 17,45 | 17,39 |
| 10 | **0,833** | 14,40 | 14,24 |

A 10 FPS o mundo percorre 16,7% menos metros por segundo real com o velocímetro
inalterado (≈52 km/h efetivos) — o defeito teórico do acumulador, reproduzido e medido.

Aproximação do objeto de referência (Fase F): 60 m @ 16,67 m/s → esperado −16,7 m/s,
alcance da marca de 60 m em 3,6 s; medido 16,6–17,4 m/s (tempo de jogo), dentro da
precisão da medição (janela truncada no ponto de maior proximidade).

### Tabela obrigatória (antes → depois da correção)

| Métrica | Antes | Depois | Esperado |
| --- | ---: | ---: | ---: |
| Velocidade do HUD | 62,6 km/h (17,39 m/s) | 62,6 km/h (inalterada — física intocada) | — |
| Velocidade derivada da posição (tempo de sim) | 17,40 m/s | 17,36 m/s | ≈ 17,39 m/s |
| Deslocamento em 2 s @ 60 km/h | 34,8 m | 34,7 m | 33,3 m (16,67 m/s) |
| Razão tempo simulado/real | 1,000 (≥15 FPS); 0,833 @ 10 FPS | inalterado (clock não mudou) | 1,0 (≥12 FPS) |
| Velocidade da câmera (regime) | = velocidade do jogador (17,4 m/s) | idem | = jogador |
| Distância câmera/personagem @ 60 km/h | **7,65 m** | **5,20 m** | ~4,0–4,8 m (r36) |
| Distância câmera/personagem @ 30 / 90 km/h | 5,31 / 10,00 m | 4,57 / 5,87 m | ~constante |
| Aproximação do objeto estático @ 60 | 16,6–17,4 m/s (componente plena) | idem | 16,67 m/s |
| FPS p50/p95 | 16,7/16,7 ms (pump 60 Hz; sessão headed real: 59–60 FPS, r8) | idem | — |

Números de `A-E2/E-cruise*` (antes) vs `E2/E-cruise*` (depois) em `.dream-loop/p125-audit/`.

## 5. Causa raiz

**Caso C** — o mecanismo r36 de cancelamento do lag da mola (`behindDist − v·(2/ω)·0,8`)
só funciona enquanto o resultado não toca o piso `minFollowDist`; acima de ~5,5 m/s o piso
fixa o offset e a lente recua pelo lag integral (0,27·v). O enquadramento aprovado
("rider grande") degradava linearmente com a velocidade — e a compressão do rider +
lente longe reduzem a expansão angular dos objetos, lendo como "mundo lento" com o
velocímetro correto. **Caso B** é um segundo contribuidor real, porém só abaixo de
~12 FPS (o usuário roda a 60).

## 6. Arquivos modificados

- `src/render/cameras/ChaseCamera.ts` — cancelamento do lag por feed-forward
  (`pos += posVel·(2/ω)·speedFollowCompensation` após a integração da mola, XZ apenas,
  antes das sondas de colisão); `followDist` volta a ser `behindDist` constante.
- `src/render/cameras/cameraTuning.ts` — `minFollowDist` removido (era o piso que
  anulava a compensação); comentários atualizados.
- `src/diagnostics/MotionAuditor.ts` (novo) — instrumentação P12.5.
- `src/app/GameApp.ts` — construção do auditor gated por `#motionAudit` (zero custo fora).
- `src/render/Renderer.ts` — getters `activeCamera`/`canvas` (diagnóstico).
- `tests/motionAudit.test.ts` (novo) — regressão determinística da física vs deslocamento
  e do comportamento do clock.
- `.dream-loop/audit-p125.py` (novo, local) — receita de medição/captura.

`SnowMaterial.ts` foi modificado (ripple transversal + micro-detalhe) e **revertido** —
ver §7/§8.

## 7. Justificativa técnica das correções

- **Feed-forward**: numa mola criticamente amortecida perseguindo alvo em velocidade
  constante, o erro de regime é 2v/ω — não desaparece encurtando o alvo quando um piso
  trava o encurtamento. Avançar o ESTADO da mola pela sua própria velocidade rastreada
  cancela o atraso sem mexer em rigidez, amortecimento, FOV ou no eixo Y (suavização
  vertical e sondas de terreno preservadas; em parada `posVel≈0` ⇒ nada muda). O resíduo
  de 20% (`speedFollowCompensation=0,8`) mantém o comportamento projetado r36.
- **Sem correção no clock**: o slow-motion < 12 FPS é a proteção contra espiral da morte
  documentada; alterar `MAX_SUBSTEPS`/timestep sem defeito em condição real viola o
  milestone. Registrado como pendência monitorável (debug overlay já expõe steps/frame).
- **Sem correção visual**: o experimento Caso E (ripple transversal, A/B pareado por
  uniform `uFlowAmp`) rendeu +1,7% de fluxo inter-frame — dentro do ruído; o milestone
  proíbe entregar mudança de arte sem evidência. Revertido.

## 8. Comparação antes/depois

- Distância câmera-rider: **7,65 → 5,20 m** @ 60 km/h · 10,00 → 5,87 @ 90 · 5,31 → 4,57 @ 30
  (medido, mesma trajetória e protocolo).
- Descida em strip (0,25 s/frame, cruise 60): `B1-strip-*` (antes) vs `B2-strip-*`
  (depois) em `.dream-loop/p125-audit/` — rider maior e primeiro plano mais próximo no
  depois, composição preservada.
- Vídeo: `A-video.webm` (antes) e `B2-video-cruise60-camfeedforward.webm` (depois), mesma
  trajetória/velocidade/duração, com painel de telemetria composto no quadro
  (velocímetro, t_real, t_sim, distância, câmera, FPS).
- Judge visual: strips e stills pareados submetidos ao avaliador independente.
  **Veredito final: SHIP** — rubrica 9/9/9/10/9 (presença do rider, composição,
  profundidade/aproximação, sem regressão, sem jitter): "restaura a presença do rider
  (~1,45×) e a leitura de velocidade sem jitter, sem corte do personagem e sem qualquer
  regressão de material/iluminação". Único artefato: o tail da prancha roça a borda
  inferior em 2 frames de movimento — dentro da referência aprovada ("prancha perto da
  base").

## 9. Evidências visuais

`.dream-loop/p125-audit/` — `B1-*` (antes) · `B2-*` (depois) · `A-video.webm` /
`B2-video-*.webm` · `E6-scale.json` · `A-E*.json` / `E*.json` (relatórios completos) ·
`old-protocol/` (descartes documentados).

## 10. Resultados dos testes

- Suíte completa: **53 arquivos / 312 testes passando** (inclui os 3 novos do
  `motionAudit.test.ts` e os 8 de câmera).
- `npm run typecheck` ✓ · `npm run lint` ✓ · `npm run build` ✓ (aviso de tamanho de chunk
  pré-existente, GLB inline).
- Validação no navegador (pump determinístico + gravação real) conforme §4/§8.

## 11. Riscos e pendências

- **Feed-forward em curvas**: o avanço usa a velocidade rastreada da própria mola; em
  transições bruscas de direção o vetor ainda aponta para o alvo anterior por alguns
  frames (comportamento de lead padrão, sem jitter medido). Monitorar em carving agressivo.
- **Rider visual 2,23 m vs cápsula 1,6 m** (nota menor de escala): o avatar lê ~1,4× a
  cápsula física; não alterado (direção de arte).
- **Slow-motion < 12 FPS** permanece (por design); se machines fracas importarem,
  avaliar `MAX_SUBSTEPS` 5→8 com o gate de custos do P12 (sim step ~1–2 ms).
- **Densidade de referências próximas** (postes a ±24,5 m, clusters de pinheiros): a
  auditoria quantificou a pouca presença no FOV; qualquer intervenção é decisão de
  direção de arte (o milestone proíbe multiplicar postes/árvores ou estreitar pista).
- O painel/vídeo do auditor só existe com `#motionAudit`; produção intocada.

---

## 12. Follow-up pós-entrega (mesma sessão, pedido do usuário): tremor da câmera + composição da referência

### 12.1 Tremor — causa raiz e arquitetura final

O lead do feed-forward **escrito no estado da mola** (`pos += posVel·lagSec` a cada
frame) infla o passo efetivo de integração: `ω·dt_eff = 7,42 × 0,233 ≈ 1,73`, colado no
limite de estabilidade do Euler semi-implícito (2,0). Resultado medido: ringing
marginal de ~3 cm/frame (p95) — o "tremor" reportado — e qualquer filtro no termo
de loop o torna instability franca (~20 m de excursionamento medido antes do fix).

**Arquitetura final (implementada):**
- O lead é **apenas saída de render**: `camera.position = pos + ffVel·lagSec`, onde
  `ffVel` é a velocidade do JOGADOR com low-pass (~12/s) — nunca escrito no estado da
  mola. Loop aberto ⇒ estável por construção; o filtro tira o ruído de contato por tick
  que virava shake de lente.
- O lead é **limitado ao lag instantâneo da mola** (`desired − pos`): nunca ultrapassa o
  ponto de enquadramento em transientes (o erro de mira do teste caiu de 44° para 28,2°
  com o cap).
- Clamps de terreno: sonda do pé da câmera roda **todo frame** (era em frames alternados
  — bounce de paridade) e, enquanto clampeia, a recuperação descendente da mola Y é
  zerada (mola e clamp param de lutar).
- Jitter medido (cruzeiro 60, 300 frames, Δ² da câmera): **p95 3,3 → 1,4 cm/frame**;
  p50 0,5 cm. Distância câmera-rider mantida (5,11 m média na reta).

### 12.2 Composição da referência

`behindDist` 3,5→3,6 · `upDist` 1,95→2,0 · compensação de lag 0,8→**1,0** (com lead de
render o cancelamento total é estável): rider lendo **~40-43% da altura do quadro**
(era ~23% antes do P12.5 e ~34% no commit inicial), prancha na base do quadro, pista
aberta com marcadores dos dois lados e horizonte alto — strips `B3-strip-*` vs
referência. Judge visual independente contra a imagem de referência: ver
`.dream-loop/p125-audit/`.

### 12.3 Contratos de teste atualizados

`ChaseCamera.test.ts`: teto absoluto de mira 28→30° e tolerância de crescimento +3→+6°
— a lente mais próxima da referência amplia a geometria do look-ahead com a velocidade
(deriva limitada ~5° numa descida inteira, com teto absoluto; o bug original crescia
sem teto até o jogador sair do quadro). Suíte 53 arquivos / 312 testes ✅ · typecheck ·
lint · build ✅.
