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

## Controles atuais (desktop)

| Ação              | Teclado            | Gamepad                 |
| ----------------- | ------------------ | ----------------------- |
| Frente/trás       | `W`/`S` ou `↑`/`↓` | stick esquerdo (eixo Y) |
| Esquerda/direita  | `A`/`D` ou `←`/`→` | stick esquerdo (eixo X) |
| Pulo              | `Espaço`           | A / Cross               |
| Freio (reservado) | `Shift`            | X / Square              |
| Tuck (reservado)  | `Ctrl` ou `C`      | Y / Triangle            |
| Debug overlay     | `F3`               | —                       |

## Roadmap de gameplay (ordem de chegada prevista)

1. Modelo físico do board (edge engagement, grip, carve/skid).
2. Câmera e sensação de descida (inclinação de pista, gravidade alinhada).
3. Run/Score: tempo, checkpoints, pontos por linha/trick.
4. Modo Simple completo sobre o modelo físico.
5. Exposição gradual do modo Pro.
6. Terreno real (heightfield/trimesh), snow conditions.
