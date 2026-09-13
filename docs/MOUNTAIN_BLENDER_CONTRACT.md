# Contrato Blender → Runtime (planejado, P7+)

A montanha graybox será substituída por conteúdo real do El Colorado exportado
do Blender. Este documento fixa a convenção **antes** do exporter existir, para
que o runtime já consuma o formato final. Nada aqui é implementado por inteiro
ainda — só as interfaces mínimas (tipos `MountainDefinition`/`TerrainGrid`).

## Arquivos de entrada do runtime

```text
terrain.glb      → mesh TERRAIN_GAME (visual + collider trimesh)
pistes.json      → PisteDefinition[]
lifts.json       → LiftDefinition[]
gameplay.json    → spawns + regions + signs (SpawnPoint/Region/Sign)
```

Hoje `buildGrayboxMountain()` produz esses mesmos dados em TS. O runtime não
muda: um `MountainLoader` futuro só traduz JSON → `MountainDefinition`.

## Convenções de nomes no Blender

### Curvas (path de pista/lift)

```text
PISTE_<id>      ex.: PISTE_blue_a, PISTE_red_b, PISTE_black_c
LIFT_<id>       ex.: LIFT_main
```

- Curvas 3D no plano do terreno (Z-up no Blender → Y-up no export).
- `PISTE_*`: pontos amostrados viram `centerline: Vec3[]`; largura vem de um
  custom property `width` na curva.
- `LIFT_*`: pontos viram `path`; custom properties `speed`, `seat_drop`,
  `bottom_station`, `top_station` (locais de empties, ver abaixo).

### Empties / auxiliares

```text
RUN_START_<id>    região circular que inicia run      (custom: radius)
RUN_FINISH_<id>   região comum de fim de run          (custom: radius)
LIFT_BOARD_<id>   zona de embarque do lift <id>       (custom: radius)
LIFT_EXIT_<id>    spawn de desembarque do lift <id>   (custom: yaw_deg)
SPAWN_<id>        spawn genérico                      (custom: yaw_deg)
```

Ex.: `RUN_START_blue_a` deve ficar sobre a cabeceira de `PISTE_blue_a`.

### Terreno

```text
TERRAIN_GAME      único mesh jogável por mundo (regras NUNCA na malha)
```

## Regras invioláveis

1. **A malha não contém regras.** Nada de nome de mesh definindo pista,
   spawn ou lift — só os JSONs e as curvas/empties acima.
2. **Um mundo.** `terrain.glb` é o mundo inteiro; não existe "scene por
   pista".
3. IDs são estáveis e kebab/snake (`blue_a` no Blender → `blue-a` no JSON):
   sessão, telemetria e replays referenciam esses ids.
4. A superfície física deve casar com a malha visual: o collider trimesh é
   gerado do MESMO TERRAIN_GAME (tolerância = triangulação; ver teste
   `Heightfield.test.ts` de contrato sampler×collider).
5. Unidades: 1 unidade = 1 m; eixo de descida livre (o definition carrega
   mundo; a convenção atual do jogo é −Z para a montanha graybox).

## Pipeline (quando implementado)

```text
Blender (.blend)
  └─ exporter (script Python) ──► terrain.glb + pistes.json + lifts.json
                                  + gameplay.json
        └─ runtime: MountainLoader → { definition, terrain }
              └─ mesmos sistemas de hoje (P7 swap test garante)
```

## O que NÃO fazer agora

- Exporter completo, GIS/QGIS/GDAL, streaming/chunks, LOD.
- Snow shader final, rider final, assets Tripo.
- Multiplayer/leaderboard/progressão.
