# Física

## Divisão de responsabilidades

| Pertence ao Rapier (via `PhysicsWorld`) | Pertence à nossa camada                       |
| --------------------------------------- | --------------------------------------------- |
| gravidade                               | edge engagement (quando o board morde a neve) |
| rigid bodies, integração                | edge grip / atrito lateral direcional         |
| collision detection                     | carving vs skidding (blend contínuo)          |
| contatos                                | sidecut → raio de curva                       |
| spatial queries (raycast etc.)          | pressão (distribuição longitudinal/lateral)   |
| movimento no ar (balístico)             | balance, pop, tuck                            |
| —                                       | snow conditions (densidade/umidade → grip)    |

Objetivo declarado: **comportamento compreensível + habilidade +
previsibilidade + sensação física convincente** — não simulação científica
perfeita.

## Estado atual (bootstrap)

- Rapier integra gravidade/colisão; o jogador é uma cápsula com rotações
  travadas.
- `PlayerMovementSystem` é um **placeholder**: velocidade alvo = intenção ×
  `moveSpeed`, com aproximação exponencial (taxa ground 10/s, air 3/s) e pulo
  fixo (`jumpSpeed = 5 m/s`). Ver ADR-008.
- `grounded` é detectado por raycast para baixo a partir do centro da cápsula
  (`PLAYER_HALF_EXTENT + margem`), excluindo o próprio corpo.
- **Observáveis já medidos na simulação** (`BoardSensingSystem`): ground
  normal, slope angle, airtime, eixos forward/lateral do board. Edge angle,
  grip, skid ratio e turn radius existem no schema como placeholders zerados —
  a telemetria e o debug overlay já os expos.
- **Atrito de contato zerado** (ADR-010): os colliders do Rapier usam
  `friction: 0`; todo grip vem da nossa camada. O combine rule padrão do
  Rapier é Average — qualquer valor em colliders criaria grip escondido.

## Modelo alvo do snowboard (próximo milestone)

Evolução planejada, cada item substituindo parte do placeholder:

1. **Edge angle** — ângulo do board em relação à neve, derivado da inclinação
   do jogador (roll) e da inclinação do terreno.
2. **Edge engagement** — função contínua de edge angle + pressão normal;
   abaixo de um limiar o board desliza (skid), acima ele morde (carve).
3. **Atrito anisotrópico** — coeficiente baixo na direção longitudinal
   (deslizar para frente) e alto no lateral (morder de lado). O blend
   carve/skid emerge do contraste longitudinal/lateral, não de um "modo".
4. **Sidecut** — quando engajado, a geometria do sidecut define o raio de
   curva em função do edge angle e do bend do board.
5. **Pressão** — distribuição longitudinal (nariz/cauda) influencia
   engagement nas pontas, pop e estabilidade; pressão total surge da
   aceleração normal desejada (centrípeta + gravidade).
6. **Pop** — energia acumulada pela flexão/pressão, liberada no timing do
   jump.
7. **Snow conditions** — multiplicadores de grip/atrito por condição
   (gelo, pó, corda), expostos como dados.

Todos os cálculos desta camada acontecem **dentro do tick fixo**, lendo
escrevendo no `PlayerState`/`BoardState` e aplicando forças/velocidades via
`PhysicsWorld`. Nada disso pode viver em meshes.

## Determinismo

- A física do Rapier é determinística por binário/versão (não garantimos
  cross-plataforma); a camada de snowboard será determinística por seed.
- Testes de determinismo rodam contra `StubPhysicsWorld` para não dependerem
  do WASM.
