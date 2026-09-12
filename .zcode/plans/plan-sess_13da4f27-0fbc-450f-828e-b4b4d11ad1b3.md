# P3 — Dois controladores, uma física (Simple / Pro)

Pipeline novo (tudo dentro da simulação exceto dispositivos):

```
Keyboard/Gamepad (InputSource, com analógicos)
  → InputSnapshot v2 (serializável, replay — mesma coisa de hoje + campos novos)
  → ControlIntentMapper.resolve() [DENTRO da Simulation, determinístico]
       (mode + AssistSettings + estado do board) → ResolvedControls
  → SnowboardPhysicsSystem (FÍSICA ÚNICA — consome controles resolvidos)
```

## 1. Camada de input

- **InputSnapshot v2** (serializável; brake/tuck viram analógicos): `{seq, moveRight (steer/lean), moveForward (peso ns), heelPressure 0..1, toePressure 0..1, brake 0..1, tuck 0..1, jump, jumpPressed}`. `RawActions`/`InputMap`/`GamepadInput` estendidos: `GamepadLike.buttons` ganha `value?: number` (LT/RT analógicos = buttons 6/7).
- **Teclado (bom para jogar, não só debug)**: `A/D` steer/lean · `W/S` peso nariz/cauda · **`Q` = heel, `E` = toe** (par natural perto de WASD; segurar = pressão 1) · `Shift` brake · `Espaço` pop · `C/Ctrl` tuck. Em Simple, Q/E/W/S são *sugestões* que o assist modula; em Pro mandam direto.
- **Gamepad Simple** (como pedido): LX steering · A pop · X brake · Y tuck (+ LY peso).
- **Gamepad Pro**: LX balance/lean · LY front-back · LT heel · RT toe (analógicos) · A pop · B brake/skid · X tuck.

## 2. Domínio de controles (`simulation/controls/`)

- `SnowboardControlIntent` (interface do milestone, levemente melhorada: campos analógicos 0..1/−1..1, `pop: boolean`).
- `AssistSettings`: `autoEdgeSelection`, `autoPressure`, `autoBalance` (bools) + `turnStabilization` (0..1). Presets: `SIMPLE_ASSIST` (todos on, stab 0,65) e `PRO_ASSIST` (todos **off**, stab 0,15 — reduz, não zera).
- `ResolvedControls` (o que a física consome): `steerYaw` (−1..1 pré-autoridade), `edgeTargetDeg` (assinado), `frontBackWeight` (−1..1), `pressure01`, `brake01`, `tuck01`, `pop`, `stabilization`.
- **Simple (assist decide)**: edge side = sinal do steering; target = |steer|×maxEdge (autoEdgeSelection); autoPressure leva a pressão ao necessário para a curva pedida **com teto 0,75 e resposta lenta (~2,5/s)** — acessível mas não ótimo (timing ruim = edge atrasada = skid); autoBalance transfere peso suavemente para dentro da curva; turnStabilization amortece yaw e slip.
- **Pro (jogador decide)**: edgeTarget = (toe−heel)×maxEdge; pressão = max(heel,toe); lean X vira pequena contribuição direta de yaw (balance); W/S/LY peso direto; brake como modificador de skid.

## 3. Física única — mudanças mínimas no `SnowboardPhysicsSystem` (mesmas equações para os dois modos)

1. **Autoridade de yaw escala com edge**: `yawRate = steerYaw × yawRateMax × yawSpeedFactor × (0,35 + 0,65×edgeGripFactor(|edge|))` — prancha plana pivota mal (skid turn fraco/escorregadio); com edge morde (carve). É o que torna "virar = colocar edge" em AMBOS os modos; o Simple só coloca edge por você.
2. **Brake analógico**: plow μ = lerp(glide, plow, brake); slipGripFactor ganha redução proporcional a brake (quebra tração mais cedo — skid deliberado).
3. **Tuck analógico**: drag factor lerp por tuck + leve perda de estabilização (tradeoff do enunciado).
4. **Peso/pressão**: `frontBackWeight` e `pressure01` alimentam `pressureGripFactor` (peso no edge morde mais); peso na cauda dá pivô extra mas escruba mais (ineficiência).
5. Nada disso cria segunda física: é a mesma função com entradas melhores.

## 4. Seleção de modo e bloqueio

- Overlay pré-corrida (boot): seleção **Simple/Pro** (teclas 1/2 ou clique) + Enter/Run para começar; `R` reinicia e volta ao menu.
- `Simulation` recebe `controlMode` + `AssistSettings` no construtor (fazem parte do estado determinístico → replay/cenários ok). `setMode` só existe pré-corrida; documentado que o futuro RunManager competitivo herdará o lock (nada de troca em corrida).

## 5. HUD/docs

- Overlay: linha MODE + assist ativas; HUD principal ganha MODE. Docs: GAMEPLAY (tabelas de controles dos dois modos + critérios), ARCHITECTURE (pipeline de controles), DECISIONS ADR-013 (uma física, dois resolvedores; autoridade×edge; assist não-ótimo por teto+lag), PROGRESS, README.

## 6. Testes/cenários (Rapier + stub)

- Mapper unit: Simple resolve edge pelo steering; Pro mapeia pressões direto; **teto/lag do autoPressure provado** (nunca chega a 1; atraso mensurável); presets de assist corretos.
- Física: **mesma física** — Simple com assists desligados ≡ Pro com intents equivalentes (estados idênticos); flat base tem autoridade fraca, com edge tem forte.
- Cenários: iniciante Simple desce a graybox inteira com steering simples (termina: critério 1); Pro sem edge quase não vira (mais difícil — critério 2); **Pro com edge limpa perde menos velocidade numa mudança de 90° que o Simple na mesma curva** (linhas mais eficientes — critério 3); teclado Q/E produz mesma trajetória do gamepad (equivalência).

## 7. Verificação

typecheck + suite (~100 testes) + lint + build; ajuste fino dos tetos do assist com os números medidos; validação ao vivo (overlay de modo, descer em Simple, carve em Pro com Q/E). Commit.
