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

### Troca de modo

Selecionada no menu pré-corrida (teclas 1/2 ou clique). A corrida nasce com o
modo fixo na `Simulation` — **não existe troca durante a corrida**; `R` volta
ao menu (estrutura herdada pelo futuro RunManager competitivo).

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

1. Modelo físico do board (edge engagement, grip, carve/skid).
2. Câmera e sensação de descida (inclinação de pista, gravidade alinhada).
3. Run/Score: tempo, checkpoints, pontos por linha/trick.
4. Modo Simple completo sobre o modelo físico.
5. Exposição gradual do modo Pro.
6. Terreno real (heightfield/trimesh), snow conditions.
