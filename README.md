# PinePeak (Snowdown)

Jogo 3D de snowboard no navegador, ambientado no **PinePeak Mountain Resort**: mundo contínuo, cinco pistas, três teleféricos, corridas cronometradas, truques, parque de neve e flocos colecionáveis.

![Menu do PinePeak](docs/design/screenshots/menus-low-poly.webp)

**Stack:** TypeScript, Three.js, Rapier 3D, Vite, Vitest.

## Galeria

![Menu principal do PinePeak](docs/screenshots/menu.png)

![Escolha de estilo e modo](docs/screenshots/style-select.png)

## Destaques

- **Mundo contínuo:** pistas, teleféricos, regiões de largada/chegada, spawns e obstáculos compartilham uma única definição de montanha; não há troca de cena ao cruzar a chegada.
- **Física de snowboard:** simulação a 60 ticks/s com Rapier, interpolação no render; modos **Simple** (controle assistido) e **Pro** (controle direto de bordas e peso).
- **Cinco pistas:** Summit Line, Pine Traverse, Ridge Run, Lake Route e Village Descent, com metas de ouro/prata/bronze.
- **Caderno de férias:** carimbos por pista (medalha, linha limpa, estilo, flocos), títulos e jaquetas desbloqueáveis.
- **Aulas com instrutores:** Lia, Teo e Bento ensinam curvas, pop, grab e 360° com feedback baseado no movimento observado.
- **Dia, clima e eventos:** luz e céu evoluem a cada subida de teleférico, com clima que altera a apresentação (não a física) e eventos diários opcionais.
- **Multidão viva:** outros riders descem pistas, fazem fila e embarcam nos lifts — só apresentação, sem interferir na simulação.
- **Entrada:** teclado, gamepad e toque; HUD e menus acessíveis, com pausa, mapa e configurações persistidas.

## Controles

| Ação | Teclado |
| --- | --- |
| Direção e giro no ar | `A` / `D` |
| Peso na prancha | `W` / `S` |
| Heel/toe edge | `Q` / `E` |
| Pop | `Espaço` |
| Frear | `Shift` |
| Agachar ou agarrar no ar | `C` ou `Ctrl` |
| Remar; segurar para andar a pé | `V` |
| Embarcar no teleférico | `F` |
| Acelerar ou pular o trajeto do teleférico | `G` / `H` |
| Mapa de pistas | `M` |

Setas equivalem a `W`/`A`/`S`/`D`. Detalhes de gamepad, modos, pistas e truques em [docs/GAMEPLAY.md](docs/GAMEPLAY.md).

## Rodando localmente

```bash
npm ci
npm run dev        # servidor Vite
npm run typecheck
npm run lint
npm test
npm run build      # build de produção
```

Atalhos: `#simple` e `#pro` iniciam diretamente no modo correspondente.

## Exemplos

O jogo aceita deep links para começar direto em um modo:

```text
http://localhost:5173/#simple
http://localhost:5173/#pro
```

Comandos de verificação:

```bash
npm test -- tests/pinepeakRide.test.ts   # simulação de uma descida
npm test -- tests/pinepeakCrowd.test.ts  # rotas da multidão contra o collider
npm run typecheck && npm run lint
```

## Arquitetura

```text
Teclado/gamepad/toque → InputManager → InputSnapshot
                                           │
                                           ▼
                         Simulation (60 ticks/s) ↔ PhysicsWorld/Rapier
                                           │
                                           ▼
                         Estado anterior + atual → Renderer (Three.js, com interpolação)
```

- `SimulationState` e `InputSnapshot` são dados serializáveis; regras usam ticks e RNG com seed, sem relógio de parede.
- A simulação depende apenas da interface `PhysicsWorld`; o render não altera posição, velocidade ou pontuação.
- Terreno e collider nascem da mesma grade assada em worker (`pinepeakBake`), com fallback na thread principal; modelos GLB complementam o mundo procedural.
- Áudio procedural mixa prancha, vento, impacto e ambiente.

```text
src/app/          GameApp, bundle do PinePeak e bake de terreno
src/simulation/   estado, física do snowboard, lifts, corridas, truques, dia/clima/férias
src/physics/      interface PhysicsWorld e adaptador Rapier
src/render/       Renderer, terreno, floresta, vila, lifts, multidão, clima e efeitos
src/input/        teclado, gamepad e toque
src/audio/        mix procedural de áudio
src/ui/           menu, HUD, resultado e mapa
src/assets/       manifest, cache e fallback de modelos
tests/            testes de simulação, pistas, multidão, assets e cenários
docs/             arquitetura, gameplay, desenvolvimento, design e auditorias
```

## Qualidade e testes

- Suíte Vitest ampla cobrindo simulação da montanha, pistas, teleféricos, contatos, multidão, parque, retry, terreno e cenários graybox.
- `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` e `npm run format:check` como portas de qualidade.
- Documentos de auditoria em `docs/audits/` registram decisões de asset, performance, contato e polimento.

## Documentação

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — fluxo de dados, contratos e mapa de módulos.
- [docs/GAMEPLAY.md](docs/GAMEPLAY.md) — pistas, modo férias, aulas, clima e controles.
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — desenvolvimento e assets.
- [docs/design/VACATION.md](docs/design/VACATION.md) — caderno de férias e progressão.

## Status

Projeto arquivado para portfólio: um jogo 3D completo no navegador, com simulação determinística, física real e forte separação entre regras, apresentação e assets.
