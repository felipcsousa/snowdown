# Arquitetura do PinePeak

`src/main.ts` cria `GameApp`, que carrega o PinePeak e liga entrada,
simulação, renderização e interface. `src/app/pinepeakBake.worker.ts` prepara
o terreno enquanto o menu está aberto. `src/app/pinepeakBundle.ts` entrega
a definição da montanha, colliders, elementos visuais e dados de jogo.

## Componentes

| Diretório                           | Responsabilidade                                                  |
| ----------------------------------- | ----------------------------------------------------------------- |
| `src/simulation/mountain/pinepeak/` | Layout, altura do terreno, pistas, teleféricos e recursos de jogo |
| `src/simulation/`                   | Estado autoritativo e passo fixo de 60 Hz                         |
| `src/physics/`                      | Adaptador Rapier e contrato de física                             |
| `src/render/mountain/pinepeak/`     | Malhas, floresta, vila, teleféricos e detalhes do resort          |
| `src/render/`                       | Cena Three.js, câmera, personagem e efeitos                       |
| `src/input/`                        | Teclado e gamepad convertidos em snapshots                        |
| `src/ui/`                           | Menu, HUD e mapa de pistas                                        |
| `src/assets/`                       | Manifest e carregamento dos GLBs do PinePeak                      |

`GameApp` roda a simulação em passos fixos e passa estados interpolados ao
`Renderer`. O código de renderização não altera a física. As regras de
corrida, pontuação e colecionáveis ficam em `GameController` e `GameSession`.

Os modelos podem ser reconstruídos com `tools/blender/animate_rider.py`,
`build_snowboard.py`, `build_pinepeak_library.py` e
`build_park_library.py`. Os GLBs gerados são versionados em `public/assets/`
para que um checkout rode sem Blender.
