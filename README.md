# PinePeak

Jogo 3D de snowboard para navegador, ambientado no PinePeak Mountain Resort.
São cinco pistas, três teleféricos, corridas cronometradas, truques, parque e
flocos colecionáveis. O jogo usa TypeScript, Vite, Three.js e Rapier.

## Começar

```bash
npm ci
npm run dev
```

Abra o endereço mostrado pelo Vite. Escolha **Jogar**, selecione **Assistido**
ou **Pro** e escolha Regular/Goofy para definir o pé da frente.
Os menus aceitam teclado e gamepad. **Esc** ou **Menu** abre a pausa, com
mapa, última descida, controles e configurações persistidas de áudio e HUD. `#simple` e `#pro` iniciam diretamente no modo correspondente.

| Ação                                      | Teclado       |
| ----------------------------------------- | ------------- |
| Direção e giro no ar                      | `A` / `D`     |
| Peso na prancha                           | `W` / `S`     |
| Heel/toe edge                             | `Q` / `E`     |
| Pop                                       | `Espaço`      |
| Frear                                     | `Shift`       |
| Agachar ou agarrar no ar                  | `C` ou `Ctrl` |
| Remar; segurar para andar a pé            | `V`           |
| Embarcar no teleférico                    | `F`           |
| Acelerar ou pular o trajeto do teleférico | `G` / `H`     |
| Mapa de pistas                            | `M`           |

As setas equivalem a `W`/`A`/`S`/`D`. Veja [gameplay e controles](docs/GAMEPLAY.md)
para o gamepad, os modos, as pistas, truques e o ciclo de corrida.

## Trabalhar no projeto

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

`npm run preview` serve o build gerado em `dist/`. Consulte
[arquitetura](docs/ARCHITECTURE.md) para o fluxo de dados e
[desenvolvimento e assets](docs/DEVELOPMENT.md) para testes, diagnósticos,
Blender e ferramentas de inspeção do PinePeak.
