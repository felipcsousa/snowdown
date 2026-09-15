# Contrato Blender → Runtime (implementado, P9)

A montanha autorada no Blender é a fonte do terreno e do layout mundial. Este
documento fixa o contrato que `tools/blender/{create,validate,export}_el_colorado.py`
produz e o runtime consome. Referência de conteúdo: docs/EL_COLORADO_BLOCKOUT.md.

## Arquivos de entrada do runtime

```text
public/assets/mountains/el-colorado/terrain.glb   → TERRAIN_GAME (visual + collider) + TERRAIN_SKIRT (só visual) + BLOCKOUT (só visual)
public/assets/mountains/el-colorado/pistes.json   → PisteDefinition[]
public/assets/mountains/el-colorado/lifts.json    → LiftDefinition[]
public/assets/mountains/el-colorado/gameplay.json → spawns + regions + signs
```

Manifest-first: as entradas vivem em `elColoradoManifest` (src/assets).

## Convenções no Blender

- **Collections:** `EL_COLORADO/{TERRAIN,PISTES,LIFTS,GAMEPLAY,BLOCKOUT,REFERENCES}`.
- **Nomes = ids:** `PISTE_<id>`, `LIFT_<id>`, `RUN_START_*`, `RUN_FINISH_*`,
  `LIFT_BOARD_*`, `LIFT_EXIT_*`, `LIFT_BOTTOM_*`, `LIFT_TOP_*`, `SPAWN_*`, `SIGN_*`.
- **Curvas 3D POLY:** pistas top→bottom; lifts bottom→top.
- **Custom properties:** pista `difficulty|width|start_region|display_label`;
  lift `type|speed_mps|seat_drop_m|display_name|bottom_station|top_station|boarding|exit_spawn`;
  regiões `radius`; saídas/spawns `yaw_deg`; placas `label|difficulty|yaw_deg`.
- **Unidades:** 1 unidade = 1 m. Z-up no Blender; **+Y = descida (sul)**.

## Conversão de eixos (fronteira exportador/loader, ADR-020)

Os JSONs saem em coordenadas Blender (`coordinate_system: "blender-z-up"`) e o
`MountainLoader` converte: `(x, y, z)_blender → (x, y=z, z=−y)_runtime` — a
mesma que o glTF aplica dentro do .glb, de modo que metadata e mesh caem no
mesmo mundo Y-up. Descida = −Z no runtime. Yaw (0° = descida) passa inalterado.

## Ids

Normalização determinística no loader: `LIFT_la_liebre` → `lift-la-liebre`
(lowercase, `_`→`-`). Sessão/telemetria/replays referenciam ids normalizados.

## Regras invioláveis

1. **A malha não contém regras** — só os JSONs e curvas/empties.
2. **Um mundo.** terrain.glb inteiro; sem "scene por pista".
3. **Visual = física:** o collider trimesh é construído dos MESMOS buffers
   extraídos de TERRAIN_GAME (ADR-019). TERRAIN_SKIRT/BLOCKOUT nunca colidem.
4. **Gerado não se edita:** os arquivos em public/ levam README e são
   regenerados pelo exporter.
5. **Validação dura:** `validate_el_colorado.py` falha o pipeline em qualquer
   violação (nomes, props, ganho de lift ≥ 20 m, folga do cabo, z-vs-terreno,
   duplicatas, transform não-finita).
