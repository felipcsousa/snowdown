# CONTEXT.md — glossário de domínio do Snowdown

Vocabulário de domínio e nomes de modules carregados de significado. Os ADRs
vivem em `docs/DECISIONS.md`; os contratos técnicos em `docs/*.md`.

## Montanha (o mundo é UM só)

- **Mountain** — o mundo contínuo: um espaço, um terreno, sem `loadLevel`.
  Hoje o jogo é o **DREAM** (P11); `#graybox` mantém o fixture de regressão.
- **MountainDefinition** — a montanha como DADO puro (pistes, lifts, regiões,
  spawns, placas). Fonte da verdade para todos os sistemas (ADR-016).
- **MountainBundle** — a montanha como JOGABILIDADE+APRESENTAÇÃO montada:
  `definition` + `worldSetup` (colisores/arena) + `attach(renderer)` (terreno,
  dressing, névoa). Builders por flavor (`buildDreamBundle`,
  `buildGrayboxBundle`) ficam atrás dessa única interface; o GameApp nunca
  monta montanha na mão (review P12.1 C1).
- **Piste** — informação semântica sobre o mundo (centerline + largura +
  dificuldade), NÃO um corredor obrigatório: entrar/sair é livre.
- **Region** — volume-gatilho circular (`run-start` com `finishRegionIds`
  explícitos, `run-finish`, `lift-boarding`).
- **Run** — a descida que o jogador realmente fez (pode cruzar N pistes);
  começa numa largada, conclui numa chegada associada, é INTERROMPIDA
  (`ABORTED`) ao embarcar num lift. Tempo = ticks rideados × fixedDt.
- **Lift / transporte** — FSM que toma posse do corpo (embarque → cadeira →
  desembarque); não é descida, nunca contamina stats.
- **Dressing** — conteúdo visual-autoral instanciado (biblioteca Blender do
  dream: vila, torres, pinheiros); collider assado junto quando sólido.

## Simulação

- **Tick / fixedDt** — o relógio autoritativo (60 Hz); gameplay deriva de
  ticks, nunca de FPS ou relógio de parede.
- **InputSnapshot** — o input serializável de um quadro; edges discretas
  carregam sufixo `Pressed` (`jumpPressed`, `liftSpeedPressed`…).
- **Fila de eventos discretos** — edges enfileiradas no `applyInput` e
  drenadas pelo primeiro tick consumidor: exatamente-uma-vez independente do
  agrupamento quadro→ticks (ADR-022).

## Apresentação

- **HudViewModel** — mapping puro (estado/sessão/perf → strings de HUD,
  prompt e debug rows); a interface é a test surface. `Hud`/`DebugOverlay`
  são views dumb que só renderizam (review P12.1 C2).
- **Névoa normal vs overview** — `FogRestore` guarda/restaura o range da
  câmera normal quando o F5 ativa o overview (idempotente por transição).
