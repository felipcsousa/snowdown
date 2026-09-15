# Gameplay

## Objetivo do produto

O jogador desce uma montanha tentando:

- completar o percurso no menor tempo possível;
- acumular pontos;
- executar linhas tecnicamente boas;
- realizar carving, skids, saltos e tricks;
- assumir riscos para aumentar o score.

## Modos de controle

### Simple (alvo do design inicial)

O jogador expressa **intenção**; o sistema administra a execução.

| Intenção   | Ação do jogador  | Sistema resolve                              |
| ---------- | ---------------- | -------------------------------------------- |
| Direção    | esquerda/direita | escolha heel/toe edge, transferência de peso |
| Freio/skid | botão de freio   | skid controlado, perda de grip progressiva   |
| Velocidade | tuck             | postura aerodinâmica                         |
| Salto      | pop              | pressão + extensão                           |

### Pro

O jogador controla aspectos físicos do snowboard diretamente: toe/heel edge,
edge angle, distribuição longitudinal de peso, pressão, balance, pop, tuck e
rotação aérea. Carving e J-turns devem **emergir do modelo físico**, não de
animações ou comandos especiais.

## Escopo atual (bootstrap — milestone 1)

Apenas a fundação:

- arena plana (plano 300×300 m) com cápsula-jogador;
- locomoção placeholder (intenção → velocidade, ver DECISIONS.md ADR-008);
- pulo simples quando grounded;
- HUD com FPS, tick, posição, velocidade, grounded e clock da simulação.

**Nada de snowboard ainda** — edge, pressão, carving etc. são o próximo
milestone (ver PROGRESS.md).

## Dois controladores, uma física (P3)

Os modos **Simple** e **Pro** produzem o mesmo `SnowboardControlIntent` e
alimentam a mesma simulação (`docs/PHYSICS.md`); quem interpreta a intenção é
o `ControlIntentResolver` com `AssistSettings` (ADR-013).

### Simple (acessível — o assist joga junto)

| Ação                    | Teclado                             | Gamepad          |
| ----------------------- | ----------------------------------- | ---------------- |
| Steering                | `A`/`D`                             | stick esquerdo X |
| Freio (skid controlado) | `Shift`                             | B                |
| Tuck                    | `C`/`Ctrl`                          | X                |
| Pop                     | `Espaço`                            | A                |
| Sugestões ao assist     | `Q`/`E` (heel/toe) · `W`/`S` (peso) | LT/RT · LY       |

O assist decide: lado do edge (pelo steering), edge alvo, transferência de
peso e pressão mínima. **Não é ótimo de propósito**: pressão automática tem
teto 0,75 e rampa lenta (~2,5/s) — timing ruim ainda derrapa; estabilização
(0,65) amortece, mas não cria grip que não existe.

### Pro (expressivo — virar é colocar edge)

| Ação                | Teclado    | Gamepad          |
| ------------------- | ---------- | ---------------- |
| Lean / balance      | `A`/`D`    | stick esquerdo X |
| Peso nariz/cauda    | `W`/`S`    | stick esquerdo Y |
| Heel edge           | `Q`        | LT               |
| Toe edge            | `E`        | RT               |
| Pop                 | `Espaço`   | A                |
| Brake/skid modifier | `Shift`    | B                |
| Tuck                | `C`/`Ctrl` | X                |

A autoridade de yaw escala com o edge engajado (prancha plana pivota mal);
lean tem contribuição direta reduzida (0,35). Assist reduzido (stab 0,15),
autos desligados. Dominar = carves limpos, menos scrub, linhas mais rápidas.

### Skating e quedas (P8 — nos dois modos)

| Ação                      | Teclado | Gamepad |
| ------------------------- | ------- | ------- |
| Skate (empurrão no plano) | `V`     | RB      |

- **Skate**: impulso ao longo do board, só com a prancha no chão, em
  velocidade baixa (morre em 8 m/s) e terreno aproximadamente plano (desliga
  acima de 4°; rampa leve = lento). Cooldown 0,7 s — atravessar o plano ou o
  runout exige empurrões repetidos; descendo rápido não vira turbo.
- **Queda (FSM RIDING → FALLEN → RECOVERING → RIDING)**: pouso duro (impacto
  no normal ≥ 8,5 m/s) ou skid instável sustentado em alta velocidade derruba
  o rider por ~2,1 s (0,9 em baixo + 1,2 recuperando o controle de forma
  rampeada). Derrubado: sem autoridade de direção/edge/pop, a prancha desliza
  e perde velocidade sozinha. `RunStats.falls` conta a transição exatamente
  uma vez. Embarcar no lift limpa a condição.

### Troca de modo

Selecionada no menu pré-corrida (teclas 1/2 ou clique). A sessão nasce com o
modo fixo na `Simulation` — **não existe troca durante a sessão**; `R` volta
ao menu (escape explícito de dev — o loop da montanha NUNCA passa por menu;
ver P7).

## Montanha contínua (P7 — o loop principal)

UMA montanha, UM mundo, UM terreno — sem levels, sem troca de scene, sem
menu entre runs. Detalhes técnicos em `MOUNTAIN_SYSTEM.md`.

```text
TOPO → escolher linha (espacial: ← BLUE · ↓ RED · → BLACK)
  → DESCER → cruzar finish → ver stats (overlay não bloqueante)
  → continuar deslizando até o lift → embarcar (F / Y)
  → subir → desembarcar no topo → nova linha → nova run
```

- **Run** começa ao cruzar uma região `run-start` (tick-based, sem relógio de
  parede) e congela ao cruzar o `run-finish` comum na base — o personagem
  segue deslizando.
- **Run ≠ piste**: a rota real (blue → off-piste → red) é registrada e
  exibida no resultado. Sair da pista é livre; nada teleporta de volta.
- **Stats da run**: tempo, distância, vertical, max/avg speed, clean carve,
  skid, airtime, falls. Score final vem depois.
- **Sessão** acumula runs, lifts e totais enquanto a página viver.

### Controles do mundo (além do ride)

| Ação                           | Teclado | Gamepad |
| ------------------------------ | ------- | ------- |
| Embarcar no lift (na zona)     | `F`     | Y       |
| Velocidade do lift 1x ↔ 4x     | `G`     | —       |
| Skip to top (dev, mesmo mundo) | `H`     | —       |

### Conteúdo atual (El Colorado blockout, P9)

- Resort autoriado no Blender a partir dos trail maps (topologia, não GPS):
  ~4,0 × 3,2 km, ~880 m de vertical, summit dome + face frontal + setores
  oeste (Yaretas), leste (Olimpo/Pioneros/Copa) e Las Zorras.
- **40 pistes** numeradas dos mapas (03–100) com dificuldade/largura autorais;
  **12 lifts** legíveis (Cóndor, El León, La Liebre, Cornisa, Yaretas,
  Colorado Chico, Pingüino, Cururo, Cono Este, Los Pioneros, La Copa, Las
  Zorras) — rede sem retorno único; offs-piste abertos entre linhas.
- Runs por regiões (18 starts em hubs altos, 4 finishes de base); rota
  piste→off-piste→piste continua livre. **F2** desenha a topologia no mundo
  (centerlines, larguras, estações, saídas, labels); **F5** é a câmera de
  overview dev. Detalhes: docs/EL_COLORADO_BLOCKOUT.md.
- A graybox anterior permanece como fixture via `#graybox` na URL (regressão
  de física/terreno; o app default carrega o El Colorado do manifest).

## Percepção de movimento (P3.5 — render only)

Câmera chase com spring/damper (vertical mais macio), look-ahead por
velocidade, blend board↔velocidade (acima de ~12 m/s a câmera confia no
movimento), collision avoidance por raycast injetado, FOV dinâmico (65°→80°
com velocidade), roll sutil pelo edge (≤ ±5°) e antecipação de pouso no ar.
Feedback provisório: vento procedural, shake/dip em impactos (|intensity| =
|vy| pré-contato) e speed lines em alta velocidade — tudo desligável
(**F6** vento · **F7** shake · **F8** speed lines · **F10** dip). Física
intocada; curvas em `render/cameras/cameraTuning.ts`.

## Roadmap de gameplay (ordem de chegada prevista)

1. El Colorado real: `terrain.glb` + JSONs (contrato MOUNTAIN_BLENDER_CONTRACT.md).
2. Score final sobre `RunStats` (combo, pontos por linha/trick).
3. Sidecut geométrico + pressão longitudinal/pop por pressão (restante do P2
   reescrito — ver PROGRESS.md).
4. Terreno/setores com snow conditions; asset pipeline GLB + compressão.
5. Exposição gradual do modo Pro + tutoriais espaciais no mundo.
