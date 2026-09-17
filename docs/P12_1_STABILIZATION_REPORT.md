# P12.1 — Relatório de estabilização técnica

**Branch:** `p12-1-stabilization` (a partir do `main` @ `11e021a`, tree limpo) ·
**Data:** 2026-09-17 · **Não houve merge para `main`.**

## 1. Situação inicial (baseline)

Comandos executados sobre o HEAD de partida (`11e021a`, P11):

| Comando | Resultado |
| --- | --- |
| `npm run typecheck` | ✅ 0 erros |
| `npm run lint` | ❌ 2 erros pré-existentes em `tests/dreamRide.test.ts` (símbolos não usados do P11) |
| `npm test` | ✅ 41 arquivos / 232 testes (~39 s) |
| `npm run build` | ✅ (warning pré-existente de chunk > 2500 kB) |

Os dois erros de lint foram resolvidos em commit próprio
(`1a67462`, remoção de import/variável não usados — nenhum teste removido).

## 2. Diagnóstico confirmado por correção

Os diagnósticos vieram de uma auditoria sobre versão anterior; cada um foi
reverificado contra o HEAD antes de qualquer mudança. Nada foi assumido.

### Correção A — Eventos discretos independentes do FPS (crítica) — PARCIALMENTE CONFIRMADO

- **Já resolvido no HEAD (não reimplementado):** `jump`/`skate` já tinham
  buffer de sim-time com dedup por `seq` (`Simulation.intentFromInput`) —
  exatamente-uma-vez em quadros multi-tick.
- **Confirmado:** `interactPressed` e os edges de lift (então `liftSpeedToggle`/
  `liftSkipToTop`; renomeados na remediação para `liftSpeedPressed`/`liftSkipPressed`)
  eram lidos crus do snapshot corrente em CADA tick
  (`Simulation.liftCommand`): um quadro com 2+ ticks disparava o mesmo
  press várias vezes (o toggle de velocidade alternava 1x↔4x e voltava ao
  original); e `GameApp.frame` chama `applyInput` ANTES do loop de ticks
  mesmo quando 0 ticks rodam — o press era sobrescrito pelo snapshot
  seguinte sem nunca ser consumido (perda em quadros 0-tick, inclusive
  jumps).
- **Extra (encontrado no smoke browser):** `KeyboardInput` faz latch de
  edges para `jump`/`skate`/`interact`, mas NÃO para `liftSpeed` (G) /
  `liftSkip` (H) — um tap keydown→keyup inteiramente entre duas amostras
  rAF sumia na camada de dispositivo, violando o contrato documentado da
  própria classe ("um tap entre samples nunca se perde").

### Correção B — Integridade das corridas e teleféricos (crítica) — CONFIRMADO (4 pontos)

1. Qualquer região `run-finish` concluía qualquer corrida
   (`RunSystem.update` filtrava todas as chegadas; associação existia só
   por convenção de nomes — ex.: `dream-run-start-pinguino` ↔
   `dream-run-finish-pinguino`).
2. Embarque no lift NÃO interrompia a corrida (comentário explícito em
   `LiftSystem.beginBoarding`) — e **divergia do contrato já documentado**
   em `docs/MOUNTAIN_SYSTEM.md` ("embarcar no lift com run RUNNING cancela
   a run"). O código realinhado à documentação, não o contrário.
3. `lastX/Y/Z` do integrador de distância não eram atualizados durante a
   pausa no transporte → salto artificial de distância/desnível no
   primeiro tick pós-desembarque.
4. HUD calculava tempo de corrida concluída como
   `finishTick − startTick` (incluindo ticks pausados no lift) enquanto
   stats/result overlay usavam ticks efetivamente rideados — definições
   divergentes.

### Correção C — Câmera F5 e névoa (alta) — CONFIRMADO

`Renderer.setOverviewCamera` é chamado TODO quadro pelo `GameApp.frame` e,
com o modo ativo, re-salvava `fogNear/fogFar` a partir do fog já
sobrescrito (2500/16000): a partir do 2º quadro em F5 a "cópia original"
ERAM os parâmetros do overview — sair do modo restaurava os valores
errados (o dream perderia a névoa aprovada 480/5400).

### Correção D — Carregamento duplicado de assets (alta) — CONFIRMADO (3 pontos)

1. `GameApp.start()` disparava um SEGUNDO `loadDreamLibrary()` concorrente,
   ignorando o `dreamLibraryPreload` aquecido no menu (campo escrito e
   nunca lido — carga dupla do mesmo GLB).
2. `AssetManager.loadAll` era sequencial e all-or-nothing sobre o
   `characterManifest`: os 3 GLBs do personagem eram baixados sempre
   embora o fluxo usasse 1; a falha de QUALQUER entry rejeitava o lote
   inteiro e o catch externo descartava até o que já tinha carregado
   (fallback primitivo mesmo com o modelo rigged disponível).
3. Promessa rejeitada ficaria cacheada para sempre (campo simples, sem
   single-flight).

## 3. Soluções implementadas

### A — Fila de eventos drenada pelo primeiro tick consumidor (`1f7cb58`, `64e5580`)

- `Simulation.applyInput` ENFILEIRA cada edge discreto (`jump`, `skate`,
  `interact`, `liftSpeed`, `liftSkip` com o `seq` do snapshot); o primeiro
  `step()` posterior DRENA a fila (swap de arrays, sem alocação por tick).
  Consumidores (`intentFromInput`, `liftCommand`) leem os eventos
  drenados; `LiftSystem` não mudou de assinatura.
- Invariantes: exatamente um tick por evento; sobrevivência a quadros
  0-tick; double-taps preservados;(edges continuam nascendo na amostragem
  — stream de replay autocontido preservado, `docs/ARCHITECTURE.md`).
- `popPressSeq`/`skatePressSeq` removidos (código morto — a drenagem já
  garante o armar uma única vez); buffers sim-time de pop/skate
  intocados.
- Latch de teclado estendido a G/H (`KeyboardInput`).
- Alternativas descartadas: zerar flags no segundo tick (perde evento em
  outras ordens de consumo); edges calculadas na simulação (quebraria o
  stream serializável). Decisão registrada em **ADR-022**.

### B — Associação explícita + ABORTED + tempo único (`dcfa033`)

- `RegionDefinition.finishRegionIds?: string[]` (run-start): associação
  explícita largada → chegadas válidas, **obrigatória e validada no
  construtor do `RunSystem`** (lista vazia ou id pendulado = erro de
  autoria com fail-fast). Nada implícito por ordem de array ou nome.
- `RunStatus` ganha `'ABORTED'`: o primeiro tick com o corpo nas mãos do
  transporte interrompe a corrida (nunca entra em `completed`/sessão);
  nova corrida parte de uma largada válida pós-desembarque com reset
  total de stats/rota/referência de distância. Isso elimina
  estruturalmente a distância artificial do teleporte da cadeira.
- Largadas só disparam com o corpo livre (`riding`).
- Tempo de corrida = `elapsedTicks × fixedDt` em TODOS os consumidores
  (HUD RUNNING e FINISHED, `RunStats.timeSec`, `ResultOverlay`) —
  definição única. HUD trata ABORTED (`#N · interrompida (lift)`).
- Autores atualizados: dream (4 pares 1:1), graybox (blue/red/black 1:1),
  `syntheticMountain` (ganha chegada da red para teste de
  incompatibilidade). Pipeline Blender: `finish_region_ids` em
  `gameplay.json` + loader (`MountainSourceData`/`MountainLoader`
  normalizam e validam); El Colorado de referência autorado por drena de
  centerline (tail ≤ 150 m da chegada — mesma regra do teste F; 14
  largadas sem drena clara mantêm todas as chegadas: dívida de autoria de
  mapa descartado, explícita no JSON).
- Alternativa descartada: pausar e atualizar a referência no embarque
  (mantinha a ambiguidade de "corrida de qual descida"). **ADR-023**.

### C — Névoa F5 idempotente (`0fc67a5`)

- Lógica extraída para `src/render/fogRestore.ts` (`FogRestore`, pura
  sobre `THREE.Fog` — testável headless, já que o `Renderer` exige WebGL):
  age SOMENTE em transições reais de estado; salva o range normal uma vez
  na entrada e restaura verbatim na saída.
- `Renderer.setOverviewCamera` delega (mantém aspect do camera overview);
  `setFogRange` re-stasheia o par normal (mudanças legítimas sobrevivem ao
  ciclo, inclusive com o overview ativo). Parâmetros visuais aprovados,
  física, personagem e terreno intocados.

### D — Single-flight + personagem por prioridade (`250f63b`)

- `createSingleFlightLoader` (`src/assets/singleFlight.ts`): warm-up do
  menu e `Play` compartilham UMA operação por recurso (terrain e library);
  rejeição LIMPA o cache — tentativa posterior refaz em vez de replayar a
  falha para sempre.
- `AssetManager.load(entry)`: um asset com cache por id; loaders por tipo
  injetáveis (testes sem rede); `loadAll` preservado para manifests de
  montanha.
- `loadCharacterByPriority` (`src/assets/characterFallback.ts`):
  rigged/skinned → morphs de pose/preStanced → rígido. Caminho feliz baixa
  1 GLB; alternativas só na falha da anterior; falha de uma não bloqueia a
  próxima; todas as falhas `console.warn` (nada silencioso); falha total →
  avatar primitivo (contrato do avatar preservado, sem degradação
  silenciosa de funcionalidades — as flags skinned/preStanced acompanham
  cada candidato).
- `GameApp`: `loadCharacter` afina para o helper; warm-up do menu loga
  falha e o `Play` refaz a operação (destino final `STG-ERR` inalterado).

## 4. Arquivos modificados

**Simulação/input:** `src/simulation/Simulation.ts`,
`src/simulation/mountain/MountainDefinition.ts`,
`src/simulation/runs/RunSystem.ts`, `src/simulation/state/RunState.ts`,
`src/simulation/mountain/LiftSystem.ts` (comentários),
`src/input/KeyboardInput.ts`.

**Montanhas/loader:** `src/simulation/mountain/dream/dreamMountain.ts`,
`src/simulation/mountain/graybox/grayboxMountain.ts`,
`src/simulation/mountain/loader/MountainLoader.ts`,
`src/simulation/mountain/loader/MountainSourceData.ts`,
`public/assets/mountains/el-colorado/gameplay.json`.

**Render/app:** `src/render/Renderer.ts`, `src/render/fogRestore.ts` (novo),
`src/app/GameApp.ts`.

**Assets:** `src/assets/AssetManager.ts`, `src/assets/singleFlight.ts`
(novo), `src/assets/characterFallback.ts` (novo).

**Testes:** `src/simulation/SimulationDiscreteEvents.test.ts` (novo, 12),
`src/simulation/runs/RunSystem.test.ts` (2 reescritos + 6 novos),
`src/simulation/mountain/LiftSystem.test.ts` (contrato renomeado),
`src/render/fogRestore.test.ts` (novo, 7), `src/assets/singleFlight.test.ts`
(novo, 4), `src/assets/characterFallback.test.ts` (novo, 5),
`src/assets/AssetManager.test.ts` (+2), `src/input/KeyboardInput.test.ts`
(+1), `tests/helpers/syntheticMountain.ts` (2ª chegada + associações),
`tests/mountainSwap.test.ts` (navega para chegada associada),
`src/simulation/scenarios/rideability.test.ts` (fixture ganha associação).

**Docs:** `ARCHITECTURE.md` (contrato de eventos discretos),
`MOUNTAIN_SYSTEM.md`, `MOUNTAIN_BLENDER_CONTRACT.md`
(`finish_region_ids`), `ASSET_PIPELINE.md`, `DECISIONS.md` (ADR-022/023),
`PROGRESS.md`.

## 5. Validação

| Comando | Baseline | Final |
| --- | --- | --- |
| `npm run typecheck` | ✅ | ✅ 0 erros |
| `npm run lint` | ❌ 2 (pré-existentes) | ✅ 0 |
| `npm test` | 41 arquivos / 232 | **45 arquivos / 269, todos ✅** |
| `npm run build` | ✅ | ✅ (~0,4 s; warning de chunk pré-existente) |

Gates pesados incluídos: `dreamRide` (7), `elColoradoRide` (2, mediana de
5), `elColorado` (6, incl. loop run+lift na montanha real) — todos
passando após a B. Verificação de mutação na A: revertido
temporariamente o consumo via fila → exatamente os 3 testes de eventos de
lift falharam (regressão real coberta); código restaurado.

### Smoke test no navegador (agent-browser + `vite preview`, build de produção)

- Boot pelo menu **SIMPLE** ✅ (marcadores `STG:*` no title até
  `STG:input`); rAF vivo, loop rodando sozinho (tick avançando).
- **Corrida:** spawn cruza a largada → `run #1 RUNNING` automático ✅.
- **Teleférico (regra B ao vivo):** teleporte de inspeção à zona de
  embarque + F único → `LIFT_BOARDING`/`dream-chair` e run **ABORTED**
  (nunca concluída) ✅; H (pós-latch) → skip → desembarque no topo
  (`RIDING`, y≈1412; ride drenada pela sessão no mesmo quadro) ✅.
- **F5/névoa (C ao vivo):** 4 ciclos com 1,5–2,5 s de hold (~90–150
  quadros ativos) → 480/5400 → 2500/16000 → restaura exatamente
  480/5400, todas as vezes ✅.
- **Assets (D ao vivo):** `performance.getEntriesByType('resource')` →
  `dream-library.glb` **×1** (era 2 concorrentes) e personagem
  **apenas** `explorer-rigged.glb` (eram 3) ✅.
- **Reinício:** R recarrega e o menu SIMPLE/PRO volta ✅.
- **Console:** 0 erros (apenas warning pré-existente do three r186 sobre
  `PCFSoftShadowMap`) ✅.
- Capturas: `dev-captures/p12-smoke-{normal,after-lift}.png`.

**Limitação declarada:** o smoke cobriu SIMPLE (o PRO não foi jogado
manualmente no navegador; seu comportamento é coberto pela suíte
`controls.test.ts`/`SimulationIntent`, intocada). Descida completa até a
chegada (conclusão de corrida por input real de teclado ao longo de
minutos) não foi executada ao vivo — a conclusão por região válida/
inválida está coberta por testes unitários e de integração, e o loop
run→lift→desembarque foi exercitado ao vivo via harness `__snowdown`.

## 6. Mudanças de comportamento (explícitas)

1. **Embarcar no lift interrompe a corrida ativa** (ABORTED, sem registro).
   Antes: corrida continuava RUNNING através do transporte. Alinhado ao
   contrato já existente em `MOUNTAIN_SYSTEM.md`.
2. **Chegada incompatível não conclui corrida** — no dream cada linha só
   conclui no seu gate; no graybox cada linha no seu gate da bacia.
   Explorar fora da pista e por outras pistas segue livre; só o gate é
   seletivo.
3. **Tempo de corrida no HUD (FINISHED)** agora = ticks rideados
   (`elapsedTicks × fixedDt`), igual ao overlay/stats (antes usava
   `finishTick − startTick`, que divergia quando havia pausa de lift).
4. **Personagem baixa 1 GLB no caminho feliz** (antes 3 sempre); falha de
   um modelo alternativo não descarta os demais.

## 7. Problemas ainda existentes / observações

- Warning do three r186 (`PCFSoftShadowMap` removido → `PCFShadowMap`):
  cosmético, pré-existente, fora do escopo (iluminação intocada).
- `elColorado` de referência: 14 largadas sem drena de centerline clara
  mantêm "todas as chegadas" — dívida de autoria registrada no
  `gameplay.json`; o mapa jogável (DREAM) é 1:1 estrito.
- `docs/MOUNTAIN_SYSTEM.md` citava "run-finish comum" — texto atualizado
  para associação explícita.
- O bug de latch G/H (encontrado no smoke) sugere rever o `GamepadInput`
  quanto a taps curtos entre amostras numa próxima passada (mesma classe
  de risco; não investigado nesta etapa).
- PROGRESS.md não tinha seção P11; P12.1 registrada ao final do arquivo.

## 8. Remediação da revisão termo-nuclear (2026-09-17, mesmo dia)

Revisão de qualidade pós-entrega apontou P1/P2/P3; todos resolvidos na
branch (comportamento externo preservado, suíte 269→271):

- **P1:** `abortRun` não zera mais `elapsedTicks` — stats congelam no aborto
  como o contrato do `RunState` documenta ("frozen at FINISHED/ABORTED").
- **P2:** `FogRestore.setNormalRange` unifica a decisão de range (o Renderer
  para de raciocinar sobre o estado interno do helper); getter morto
  `stashedRange` removido; `CharacterAttach.model` agora é `THREE.Group` — o
  único cast vive no helper, que é quem sabe que os candidatos são GLBs.
- **P3:** `RegionDefinition` virou union discriminada
  (`RunStartRegion` exige `finishRegionIds` em COMPILE TIME; loader
  constrói por kind e valida `finish_region_ids` — presença e resolução
  para run-finish); edges do InputSnapshot renomeadas para o sufixo
  `Pressed` (`liftSpeedPressed`/`liftSkipPressed` — mesmo vocabulário de
  `jumpPressed`, distinguindo dos estados HELD do `RawActions`); latch do
  `KeyboardInput` colapsado numa tabela binding→ação; drain da fila de
  eventos dobrado uma vez num record por kind (deleta `hasTickEvent`).

## 9. Aprofundamentos da revisão de arquitetura (C1–C3, mesmo dia)

Review de arquitetura (relatório HTML em $TMPDIR) elegeu 3 candidatos;
implementados como follow-up na mesma branch:

- **C1 — seam `MountainBundle`**: builders por flavor (`dreamBundle`,
  `grayboxBundle`) atrás de `definition + worldSetup + attach(renderer)`;
  montagem de montanha (torres/dressing/colliders/fog) sai do GameApp
  (540→455 linhas). Terceira montanha = builder novo, zero edit no app.
- **C2 — `HudViewModel`**: mapping puro de HUD/prompt/debug rows
  (interface = test surface); GameApp 724→540; `format.ts` testado.
- **C3 — `DebugControls`**: segundo adapter (FakeTarget) torna a seam
  real; guarda `e.repeat` (auto-repeat alternava toggles ~30×/s).
- **`CONTEXT.md`** criado (glossário de domínio + modules nomeados).

## 10. Critério de conclusão

- [x] Eventos discretos consumidos exatamente uma vez (fila + latch; testes
      1:1, [0,2], [0,1,2,5]; mutação validou a cobertura)
- [x] Corridas não concluem por regiões incompatíveis (associação explícita
      validada no construtor)
- [x] Embarque interrompe corrida ativa (ABORTED; testado unitário +
      integração + ao vivo)
- [x] Estatísticas sem transporte (abort estrutural + teste pós-desembarque)
- [x] F5 restaura a névoa exatamente (idempotente; ao vivo, 4 ciclos)
- [x] Carregamento sem trabalho duplicado (single-flight; ao vivo: 1 fetch
      por recurso)
- [x] Typecheck, lint, testes (269) e build passando
- [x] Sem regressões conhecidas nas funcionalidades modificadas (gates de
      ride incluídos)
- [x] Pós-review: aprofundamentos C1–C3 aplicados (seção 9)

Base estável para a **P12.2 — World Design** e a produção visual do DREAM.
