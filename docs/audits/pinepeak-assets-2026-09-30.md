# Auditoria dos assets PinePeak

Os assets continuam no checkout e no jogo. Não há evidência de remoção no histórico examinado: o commit `d309722` introduziu cadeira quádrupla, estações, snowcat e circulação completa pela roldana; todos os respectivos nós também existem no GLB de HEAD.

## Fontes e integração

| Asset                                | Fonte                               | Integração                                                     |
| ------------------------------------ | ----------------------------------- | -------------------------------------------------------------- |
| Cadeira quádrupla                    | tools/blender/lift_chair.py         | pinepeak-library.glb: LIFT_CHAIR; PinePeakLiftVisuals          |
| Estações                             | tools/blender/lift_station.py       | LIFT_STATION_BASE / LIFT_STATION_TOP; pinepeakLibrary.ts       |
| Snowcat (máquina de preparar pistas) | tools/blender/snowcat.py            | SNOWCAT_body / tracks / implements; pinepeakSnowcats.ts        |
| Raposa e íbex                        | tools/blender/import_ai_props.py    | ambient-props.glb: AMB_FOX / AMB_IBEX; pinepeakAmbientProps.ts |
| Loop das cadeiras                    | src/simulation/mountain/LiftLoop.ts | LiftSystem.chairPoses → PinePeakLiftVisuals.sync               |

A roldana e as cadeiras seguem a mesma simulação. As cadeiras desaceleram nos terminais e continuam pelo arco de retorno; a roda acompanha a fase do cabo. Não precisam de uma animação Blender independente.

## Evidência local

Inspeção da sessão local em 30/09/2026:

- Três lifts com modelos detalhados de estações e cadeira.
- Summit Express: 129 instâncias de cadeira; todas as 129 mudaram de arco entre duas amostras da simulação.
- Grupo pinepeak-snowcats presente, com sete meshes por material para as três máquinas posicionadas.
- Seis raposas e seis íbexes instanciados; oito zonas de decoração estática carregadas.
- Screenshot: out/village-audit/lift-recovered.png. A estação, cadeiras e snowcat ao fundo estão visíveis.
- 44 testes passaram em cinco arquivos: LiftLoop, pinepeakLoop, pinepeakStations, pinepeakSnowcats e pinepeakAmbientProps. Incluem continuidade por duas voltas completas, encaixe dos terminais e posicionamento dos props.

## Onde a integração pode falhar

`pinepeakWorld.applyLibrary` troca floresta, depois vila, racks, snowcats, ambiente e lifts em sequência. Uma exceção no passo da vila impede os passos seguintes. Durante o refinamento de superfícies, um atributo de superfície chegou também à geometria de vidro e tornou incompatível sua combinação com os vidros do lodge/capela. Essa falha transitória foi corrigida antes desta auditoria; o teste de mistura de prédios autorais com lodge/capela agora cobre esse caso. Não prova que tenha sido a causa de qualquer desaparecimento anterior relatado pelo usuário.

## Recomendação

Reutilizar os assets, os carregadores e o loop existentes. Não importar novamente nem duplicar posicionamentos. Os modelos já estão incorporados na versão local atual.

Próxima melhoria de robustez: preparar cada substituição antes de remover o fallback e isolar erros por subsistema, mantendo a mensagem de falha identificável. Uma falha de edifício não deve impedir a cadeira, estação ou máquina de carregar. Acrescentar um teste de integração da biblioteca GLB inteira com verificações dos nós obrigatórios e do carregamento parcial.

Para visibilidade: máquinas ficam junto às bases/topos dos lifts, não no centro da praça; animais ficam junto à floresta e nas encostas. Melhorar sinalização e trajetos de descoberta preservando os corredores e colliders existentes. Reposicionamento é uma decisão de composição, não recuperação de assets perdidos.
