# Desenvolvimento e assets

## Verificar alterações

| Comando                | Verifica                        |
| ---------------------- | ------------------------------- |
| `npm run typecheck`    | Tipos TypeScript                |
| `npm run lint`         | Regras ESLint                   |
| `npm run format:check` | Formatação Prettier             |
| `npm test`             | Testes unitários e de simulação |
| `npm run build`        | Typecheck e bundle de produção  |
| `npm run preview`      | Serve o build gerado            |

`npm run format` aplica o Prettier. Os testes em `tests/pinepeak*.test.ts`
cobrem terreno, descida, lifts, park e mobiliário. Os testes em `src/` cobrem
as regras compartilhadas de entrada, simulação, física e renderização.

O jogo distribuído carrega apenas o PinePeak. As montanhas usadas só em
testes (a graybox e as sintéticas) vivem em `tests/fixtures/` e
`tests/helpers/`; o código de produção em `src/` não as importa.

## Assets do jogo

`src/assets/AssetManifest.ts` declara os modelos carregados pelo app. Os
GLBs distribuídos estão em `public/assets/characters/` e
`public/assets/pinepeak/`; as fontes Blender ficam em `assets/characters/`
e `assets/pinepeak/`. O checkout já traz os GLBs, então Blender não é
necessário para rodar o jogo.

| Asset                                 | Fonte e gerador                                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Rider animado                         | `assets/characters/explorer_rigged.blend` → `tools/blender/animate_rider.py`                                                         |
| Rider de fallback (poses e rígido)    | `public/assets/characters/snowboarder-poses.glb` e `snowboarder.glb`; `assets/characters/snowboarder_poses.blend`; sem script        |
| Prancha e bindings                    | `tools/blender/build_snowboard.py` → `assets/characters/snowboard.blend` e `public/assets/characters/snowboard.glb`                  |
| Pinheiros, lifts e racks              | `tools/blender/build_pinepeak_library.py` → `assets/pinepeak/pinepeak_library.blend` e `public/assets/pinepeak/pinepeak-library.glb` |
| Placas, pórticos e mobiliário do park | `tools/blender/build_park_library.py` → `assets/pinepeak/park_library.blend` e `public/assets/pinepeak/park-library.glb`             |

Para reconstruir os GLBs, execute na raiz do repositório com Blender
disponível no `PATH`:

```bash
blender -b assets/characters/explorer_rigged.blend -P tools/blender/animate_rider.py
blender -b --factory-startup -P tools/blender/build_snowboard.py
blender -b -P tools/blender/build_pinepeak_library.py
blender -b -P tools/blender/build_park_library.py
```

O rider tenta primeiro o modelo animado, depois as variantes de pose e
rígida; se todas falharem, usa um avatar primitivo. A biblioteca de park é
opcional e tem visual procedural como fallback. Terreno e cenário são
assados em um Web Worker enquanto o menu aparece, com fallback na thread
principal.

## Inspecionar terreno e desempenho

```bash
node tools/pinepeak/run.mjs /tools/pinepeak/inspect.ts pinepeak.png
node tools/pinepeak/run.mjs /tools/pinepeak/flow.ts
node tools/pinepeak/run.mjs /tools/pinepeak/curvature.ts
node tools/pinepeak/run.mjs /tools/pinepeak/edges.ts
node tools/pinepeak/run.mjs /tools/pinepeak/timing.ts
```

`inspect.ts` grava um PNG do terreno (o argumento é o nome do arquivo);
`timing.ts` mede o tempo de bake do terreno, da montanha e do cenário.

No jogo, `F2` mostra a topologia no mundo; `F3` abre telemetria; `F4` ativa
gizmos (teclas `1`–`8` escolhem cada um); `F5` usa a câmera aérea; `F9`
exporta a telemetria da sessão. `F6`, `F7`, `F8` e `F10` alternam camadas de
feedback. `#debug` mostra o HUD de depuração e `#motionAudit` habilita a
auditoria de movimento no carregamento.

O build atual inclui Rapier no chunk principal e o Vite pode avisar sobre
seu tamanho. Para investigar desempenho em uma máquina específica, use o
overlay `F3` e os tempos do DevTools antes de alterar LOD, sombras ou
resolução adaptativa.
