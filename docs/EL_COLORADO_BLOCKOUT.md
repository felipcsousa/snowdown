# El Colorado — Blockout V1 (P9)

> **Terminologia correta (P9):** este mundo é uma **topologia derivada dos trail
> maps + blockout autoral** — não "El Colorado real". Os mapas de referência são
> perspectivas estilizadas de pista, não GIS; nenhuma coordenada aqui é
> levantamento geográfico. Objetivo: fidelidade topológica + perceptual +
> escala crível.

Este documento é a Fase A do P9 (topologia antes de detalhe de terreno) e, ao
mesmo tempo, o registro permanente do conteúdo autoriado: o que veio dos mapas,
o que foi interpolado e o que continua incerto.

## Fontes de referência

| Arquivo | Conteúdo |
| --- | --- |
| `assets/mountains/el-colorado/reference/trail_map_overview.png` | Visão geral do resort a partir do vale (vista 3D perspectiva) |
| `assets/mountains/el-colorado/reference/trail_map_central.png` | Setor central/frontal (La Liebre, El León, Cóndor, Cornisa, Pingüino, Cururo) |
| `assets/mountains/el-colorado/reference/trail_map_east.png` | Setor leste (Cornisa oeste, Cono Este, Los Pioneros, La Copa, conexão La Parva) |
| `assets/mountains/el-colorado/reference/trail_map_app_3d.mp4` | Vídeo do app 3D oficial (Mapbox) — confirma o feixe oeste 74–84, o leque central, os itinerários 21–24 e as bacias 44–70 |

As imagens também vivem dentro do `.blend` como referências não-renderizáveis
(collection `REFERENCES`) e câmeras de referência reproduzem aproximaadamente os
pontos de vista dos mapas.

## Convenção de coordenadas

- **Blender (autoria):** Z-up. `+X` = leste (direita do mapa), `+Y` = sul /
  descida (base do mapa), `+Z` = cima. 1 unidade = 1 m.
- **Runtime (jogo):** Y-up. Conversão na fronteira exportador/loader:
  `runtime.x = blender.x`, `runtime.y = blender.z`, `runtime.z = -blender.y`
  (mesma conversão do glTF, que o Blender aplica sozinho no `.glb`; os JSONs
  são convertidos no `MountainLoader`).
- Descida = `-Z` no runtime (convenção do projeto; yaw 0° olha para a descida).
- Mundo jogável centrado perto da origem: `x ∈ [-2000, 2000]`,
  `y(blender) ∈ [-1400, 1800]`.

## Escala escolhida (design bounds, NÃO fatos do resort real)

| Grandeza | Valor |
| --- | --- |
| Largura útil (x) | ~4,0 km |
| Profundidade útil (y) | ~3,2 km |
| Cota da cúpula do summit | ~980 m |
| Cota do vale/base principal | ~100–160 m |
| Desnível vertical | ~880 m |
| Célula da malha TERRAIN_GAME | 16 m (~50k vértices, ~100k triângulos) |

## Topologia (Fase A — grafo do resort)

Interpretação dos mapas como grafo. Nós = estações/junções; arestas = pistas,
traverses e lifts. `→` indica descida.

### Nós principais

| Nó | Posição Blender (x, y) aprox. | Cota aprox. |
| --- | --- | --- |
| Summit dome / praça | (-150, -650) | 970 |
| Leque frontal Oeste (pistes 3–4) | (-330, -500) | 900 |
| Leque frontal Central (5–7) | (-40, -540) | 900 |
| Leque frontal Leste (8–15) | (150, -470) | 880 |
| Topo La Liebre | (-330, -540) | 830 |
| Topo El León | (-180, -350) | 780 |
| Topo Cóndor | (100, -480) | 860 |
| Cornisa oeste (saída do summit) | (-40, -740) | 900 |
| Cornisa topo leste / portal leste | (1060, -330) | 780 |
| Olimpo (sela do setor leste) | (1140, 180) | 650 |
| Topo Cono Este | (1190, -120) | 790 |
| Topo Los Pioneros | (1540, -280) | 800 |
| Topo Yaretas | (-1020, -120) | 570 |
| Topo Colorado Chico | (-620, 200) | 470 |
| Topo Pingüino | (-150, 480) | 460 |
| Topo Cururo | (380, 520) | 440 |
| El Mirador (restaurante, meio da face) | (-20, 560) | 380 |
| Base principal (vila central) | (0..300, 1100..1300) | 110–140 |
| Base oeste (Colorado Chico / Yaretas) | (-1100..-400, 1000..1200) | 130–180 |
| Base da La Copa / vale leste | (1230, 1000) | 330 |
| Las Zorras / Base Cóndor | (1200, 1400) | 150 |

### Arestas — lifts (12)

Cada lift é `LIFT_<id>` (curva 3D) + empties `LIFT_BOTTOM/TOP/BOARD/EXIT_<id>`.

| Lift | De (baixo) → Para (topo) | Setor que abre |
| --- | --- | --- |
| `lift-condor` | Base principal (300, 1050) → topo Cóndor (100, -480) | Coluna central: face inteira |
| `lift-el-leon` | Mirador (-60, 480) → face central (-180, -350) | Leques 5–7 e 10–11 |
| `lift-la-liebre` | Face oeste (-340, -140) → topo oeste (-330, -540) | Pistes 3–4 |
| `lift-cornisa` | Portal leste (1060, -330) → crista do summit (-80, -660) | Sobe do setor leste para o summit (ganho +240 m; serviço oposto ao sentido real incerto — ver desvios) |
| `lift-yaretas` | Vale oeste (-1150, 780) → crista oeste (-1020, -120) | Setor Yaretas (73–75) |
| `lift-colorado-chico` | Base oeste (-520, 950) → banco oeste (-620, 200) | 76/78 + ligação Yaretas |
| `lift-pinguino` | Base central (-80, 1100) → banco central (-150, 480) | Verdes 79/80/82/83 |
| `lift-cururo` | Base leste (430, 1080) → banco leste (380, 520) | 85/86/87/89 |
| `lift-cono-este` | Vale leste (1080, 420) → cone (1190, -120) | 38/44 + Olimpo |
| `lift-los-pioneros` | Vale leste (1480, 520) → bacia alta (1540, -280) | 50/58/67/70 |
| `lift-la-copa` | Vale leste baixo (1230, 1000) → Olimpo sul (1170, 380) | 38/44/56 retorno |
| `lift-las-zorras` | Las Zorras (1230, 1400) → morrote (1180, 850) | 99/100 iniciantes |

Nenhum setor inferior depende de UM único lift de retorno: base oeste tem
chico+yaretas, base central tem pinguino+condor, base leste tem cururo+la-copa,
Las Zorras tem zorras+la-copa (via 99).

### Arestas — pistas (40, ids = números visíveis nos mapas)

Grau derivado da cor visível nos mapas. Larguras autorais (mapas não as dão).
Starts adicionais validados por teste de conectividade: `start-face-east`
(verdes 16/18 da face leste).

| id | Grau | Largura | Rota (resumo) | start region |
| --- | --- | --- | --- | --- |
| `piste-03` | red | 16 | Summit → face oeste → 78 | start-summit-west |
| `piste-04` | red | 14 | Summit → face oeste → 76 | start-summit-west |
| `piste-05` | red | 14 | Summit central → 82 | start-summit-central |
| `piste-06` | blue | 26 | Summit central → Mirador → 80 | start-summit-central |
| `piste-07` | red | 14 | Summit central → 85 | start-summit-central |
| `piste-08` | red | 14 | Face leste → 85 | start-summit-east |
| `piste-09` | red | 14 | Face leste → 87 | start-summit-east |
| `piste-10` | blue | 24 | Topo Cóndor → Mirador → 80 | start-summit-east |
| `piste-11` | red | 16 | Topo Cóndor → 85 | start-summit-east |
| `piste-13` | blue | 22 | Face leste → 86 | start-summit-east |
| `piste-15` | blue | 20 | Face leste → 87 | start-summit-east |
| `piste-16` | green | 26 | Face leste baixa → 89 | start-condor-top |
| `piste-18` | green | 26 | Face leste → vale leste (longa) | start-condor-top |
| `piste-25` | black | 10 | Traverse-técnico summit → crista | start-cornisa-west |
| `piste-26` | black | 10 | Crista da cornisa → portal leste | start-cornisa-mid |
| `piste-31` | red | 14 | Portal leste → Olimpo | start-cornisa-top |
| `piste-38` | red | 14 | Olimpo → cone sul | start-olimpo |
| `piste-44` | blue | 22 | Cone → vale leste | start-olimpo |
| `piste-50` | blue | 24 | Pioneros → vale leste (longa) | start-pioneros |
| `piste-56` | red | 14 | Pioneros → vale leste | start-pioneros |
| `piste-58` | green | 26 | Pioneros meio → 50 | start-pioneros |
| `piste-67` | blue | 20 | Pioneros → 56 | start-pioneros |
| `piste-70` | black | 10 | Pioneros leste (íngreme) | start-pioneros |
| `piste-73` | red | 14 | Yaretas → vale oeste | start-yaretas |
| `piste-74` | blue | 20 | Yaretas → vale oeste | start-yaretas |
| `piste-75` | blue | 20 | Yaretas → vale oeste | start-yaretas |
| `piste-76` | blue | 22 | Chico → base oeste | start-chico |
| `piste-78` | blue | 22 | Chico → base oeste | start-chico |
| `piste-79` | green | 26 | Banco central → 80 | start-mirador |
| `piste-80` | green | 30 | Mirador → base principal | start-mirador |
| `piste-81` | blue | 22 | Banco oeste-central → base | start-mirador |
| `piste-82` | green | 26 | Banco central → base | start-mirador |
| `piste-83` | green | 28 | Pingüino → base central | start-pinguino |
| `piste-85` | blue | 22 | Banco leste → base leste | start-mid-east |
| `piste-86` | blue | 22 | Banco leste → base leste | start-mid-east |
| `piste-87` | blue | 22 | Banco leste → base leste | start-mid-east |
| `piste-89` | blue | 22 | Cururo → Las Zorras | start-cururo |
| `piste-97` | blue | 24 | Base Cururo → Las Zorras (vale) | start-valley-east |
| `piste-99` | green | 30 | Morrote Zorras → base Zorras | start-copa-base |
| `piste-100` | green | 30 | Morrote Zorras → base Zorras | start-copa-base |

Pistes legíveis nos mapas mas NÃO implementadas no P9 (recorte deliberado,
documentado): `1, 2` (itinerários off-piste norte), `5a, 12, 14, 17, 19, 45,
77, 84` (paralelas redundantes dos leques), `27–30, 32–37, 46–49, 51–55, 59–66,
68, 69, 71, 90–96, 98` (bacias leste/bowls avançados), `20–24` (itinerários de
crista). O terreno mantém essas zonas navegáveis como off-piste aberto (§35).

### Arestas — traverses/conexões (sem piste id; terreno aberto)

- Summit ↔ leques: aberto (bacia rasa).
- `piste-26` ↔ portal leste ↔ Olimpo: crista navegável.
- Base oeste ↔ base principal: vale plano (P8 skating).
- Base principal ↔ base leste (Cururo) ↔ Las Zorras: vale + 89/97.
- Olimpo ↔ vale leste: 38/44/50/56 + lifts.

### Regiões de run (RUN != PISTE)

Starts (hubs altos): `start-summit-west/central/east`, `start-cornisa-west/mid/top`,
`start-condor-top`, `start-yaretas`, `start-chico`, `start-pinguino`,
`start-mirador`, `start-mid-east`, `start-cururo`, `start-valley-east`,
`start-olimpo`, `start-pioneros`, `start-copa-base`.

Finishes (hubs baixos): `finish-base-main`, `finish-base-west`,
`finish-base-east`, `finish-las-zorras`.

## Autoria no Blender

### Organização da cena (`assets/mountains/el-colorado/source/el_colorado.blend`)

```text
EL_COLORADO
├── TERRAIN
│   ├── TERRAIN_GAME      (malha jogável; única fonte de colisão)
│   └── TERRAIN_SKIRT     (horizonte placeholder, NÃO colide, não-json)
├── PISTES/PISTE_<n>      (curvas 3D; props: difficulty, width, start_region)
├── LIFTS/LIFT_<id>       (curvas 3D; props: speed_mps, seat_drop_m,
│                          display_name, bottom_station, top_station,
│                          boarding, exit_spawn)
├── GAMEPLAY
│   ├── RUN_START_*/RUN_FINISH_*  (empties; prop radius)
│   ├── LIFT_BOARD_*/LIFT_EXIT_*  (empties; radius / yaw_deg)
│   ├── LIFT_BOTTOM_*/LIFT_TOP_*  (empties das estações)
│   ├── SPAWN_*                   (empties; prop yaw_deg)
│   └── SIGN_*                    (empties; label, difficulty, yaw_deg)
├── BLOCKOUT              (massas de prédios da vila, primitivas)
└── REFERENCES            (imagens dos mapas + câmeras de referência)
```

### Scripts (`tools/blender/`)

| Script | Papel |
| --- | --- |
| `el_colorado_layout.py` | Dados de autoria puros (topologia, features de terreno) — sem bpy |
| `create_el_colorado_blockout.py` | Constrói a cena inteira deterministicamente e salva o .blend |
| `validate_el_colorado.py` | Valida contrato no .blend (nomes, props, coerência, z-vs-terreno) |
| `export_el_colorado.py` | Exporta `terrain.glb` + 3 JSONs para `public/assets/mountains/el-colorado/` |

Comandos (Blender 5.2.1 LTS, `/Applications/Blender.app/Contents/MacOS/Blender`):

```sh
BLENDER=/Applications/Blender.app/Contents/MacOS/Blender
$BLENDER --background --python tools/blender/create_el_colorado_blockout.py
$BLENDER --background assets/mountains/el-colorado/source/el_colorado.blend \
  --python tools/blender/validate_el_colorado.py
$BLENDER --background assets/mountains/el-colorado/source/el_colorado.blend \
  --python tools/blender/export_el_colorado.py
```

### Terreno (macro-forma autoriada, NÃO ruído)

TERRAIN_GAME é deslocada por soma intencional de features (domo, cristas,
bacias, bancos, vale, contenção) definidas em `el_colorado_layout.py`; os
corredores das pistas reamostram/alisam o terreno num raio de
`width/2 + ~15 m` (grooming), preservando a grede macro. Ordem §15 do P9
respeitada no script: massa → estações → lifts → pistas → ajustes → empties.

### Horizonte placeholder

`TERRAIN_SKIRT`: anel de cristas low-poly ao redor do mundo jogável, mesmo GLB,
**excluído do collider e dos JSONs** (loader só colide `TERRAIN_GAME`).

## Pipeline runtime

```text
terrain.glb ──► TERRAIN_GAME ─► visual (vertex colors) ┐
                                              └────────┴─► Rapier trimesh (MESMO mesh)
pistes.json / lifts.json / gameplay.json (Blender Z-up)
        └─► MountainLoader: normaliza ids, converte eixos, valida, monta
            MountainDefinition ─► sistemas P7 inalterados
```

- **Estratégia TerrainGrid (§6, opção A):** `TerrainGrid` permanece como
  representação de graybox/montanhas sintéticas (testes/fixtures). Para El
  Colorado ele NÃO é fonte de forma — a malha do Blender é autoritativa e o
  trimesh do Rapier é construído dela (ADR-019).
- **Consultas de terreno (§31):** gameplay já consulta só via raycast do port
  (`GroundProbeSystem`, câmera). Posições de carga (torres, placas) usam
  raycast contra o mesh carregado. Nenhum cache de alturas foi necessário.
- **Seleção de conteúdo:** `#graybox` na URL carrega a graybox (fixture de
  dev/regressão); default = el-colorado.

## Desvios deliberados dos mapas

- Setores leste comprimidos (~60% da distância relativa) para caber no bound
  de 4 km mantendo a frente central proporcional.
- `Base Cóndor` vira a zona `finish-las-zorras`; a estrada (tracejado amarelo)
  não é modelada (P10+).
- Vulcão/cone do setor leste simplificado num único cone (Cono Este).
- Cotas absolutas reais (~2.400–4.100 m) comprimidas para ~100–980 m: escala
  jogável; proporção vertical ≈ 0,55 da real para manter descidas de 2–4 min.
- `Cornisa`: o sentido real de subida é incerto nos mapas (o app 3D sugere
  base a sudoeste); aqui o lift SOBE do portal leste para a crista do summit
  para garantir ganho positivo e dar ao setor leste retorno ao topo.
- A base plana exige propulsão de skate (P8); neste WIP do P8 o skate ainda
  não propulsa — as zonas planas da base podem prender o jogador até o P8
  terminar (nada de funis artificiais no terreno para compensar, §33).

## Incertezas / o que continua aproximado

- Cores/dificuldade de algumas pistas dos leques variam entre os dois mapas
  (ex.: 8/9 aparecem red no central e como parte do leque azul no overview);
  prevaleceu o mapa central (mais próximo).
- Numeração 99/100/“00” no canto inferior direito do overview é parcialmente
  ilegível; assumido 99/100 (padrão da numeração).
- Posições de estações inferem-se das linhas dos lifts nos mapas (±50 m).
- O anel `Cornisa` real contorna uma cornija de crista; aqui é a crista sul
  do domo — deslocada para dentro do bound oeste.

## Registro de performance (preenchido no fim do milestone)

| Métrica | Valor |
| --- | --- |
| Vértices / triângulos do terreno | 50.451 / 100.000 (célula 16 m) |
| Tamanho terrain.glb / JSONs | 5,8 MB / ~44 KB (pistes 22 KB, lifts 11 KB, gameplay 10 KB) |
| Triângulos do collider | 100.000 (MESMO mesh do visual — ADR-019) |
| Tempo de carga (dev local) | ~2–3 s do clique no modo até o primeiro frame na montanha |
| FPS representativo | 75 (constante em summit, face, base, overview e lift) |
| Draw calls (vista do summit) | terreno 1 + skirt 1 + ~12 lifts (cabo+torres+estações+cadeiras) + placas + debug (F3): dezenas, sem culling extra |
