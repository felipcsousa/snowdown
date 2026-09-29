# PinePeak

Jogo 3D de snowboard para navegador, ambientado no PinePeak Mountain Resort.
O projeto usa TypeScript, Vite, Three.js e Rapier. O mundo é gerado a partir
de `src/simulation/mountain/pinepeak/`; os modelos Blender complementam a
geometria procedural.

## Rodar

```bash
npm ci
npm run dev
```

Abra o endereço exibido pelo Vite. `npm run build` gera `dist/` e
`npm run preview` serve esse build. Os assets em `public/assets/characters/`
e `public/assets/pinepeak/` são necessários para o visual completo; o jogo
tem alternativas procedurais para falhas de carregamento.

## Jogar

Escolha Simple ou Pro no menu. `#simple` e `#pro` iniciam diretamente no modo
correspondente. Há cinco pistas, três teleféricos, corridas cronometradas,
truques, flocos colecionáveis e um mapa de pistas.

| Ação                                      | Tecla                |
| ----------------------------------------- | -------------------- |
| Direção                                   | `A` / `D`            |
| Peso e giro no ar                         | `W` / `S`, `A` / `D` |
| Borda da prancha                          | `Q` / `E`            |
| Pular                                     | `Espaço`             |
| Frear                                     | `Shift`              |
| Agarrar no ar                             | `C` ou `Ctrl`        |
| Remar; segurar para andar a pé            | `V`                  |
| Embarcar no teleférico                    | `F`                  |
| Acelerar ou pular o trajeto do teleférico | `G` / `H`            |
| Mapa                                      | `M`                  |
| Hora do dia                               | `T`                  |

Há suporte a gamepad. `#low` reduz a qualidade visual em máquinas mais
lentas. `F3`, `F4` e `F9` oferecem diagnósticos para desenvolvimento.

## Desenvolvimento

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

Os testes de física usam algumas montanhas sintéticas e uma graybox como
fixtures locais. Elas não são selecionáveis no jogo. Consulte
[a arquitetura](docs/ARCHITECTURE.md) para localizar o código principal.

As fontes Blender usadas pelo PinePeak ficam em `assets/characters/` e
`assets/pinepeak/`. Os scripts correspondentes ficam em `tools/blender/`.
Os arquivos GLB distribuídos ficam em `public/assets/`.
