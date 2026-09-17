# Contrato Blender → Runtime (implementado, P9; autoria P9.5)

A montanha autorada no Blender é a fonte do terreno e do layout mundial. Este
documento fixa o contrato que `tools/blender/{validate,export,seat}_el_colorado.py`
consomem e o runtime usa. Referência de conteúdo: docs/EL_COLORADO_BLOCKOUT.md.

## Fonte da verdade (P9.5, ADR-021)

`assets/mountains/el-colorado/source/el_colorado.blend` editado à mão é
autoritativo. O bootstrap procedural (`create_el_colorado_blockout.py` +
`el_colorado_layout.py`) está congelado (recusa sobrescrever sem
`-- --force-rebuild`). O exporter/validator leem o estado salvo da cena —
nunca rederivam dados do Python.

## Arquivos de entrada do runtime

```text
public/assets/mountains/el-colorado/terrain.glb   → TERRAIN_GAME (visual + collider) + TERRAIN_SKIRT + ANDES_NEAR/ANDES_FAR + BLD_* + DRESS_* (só visual)
public/assets/mountains/el-colorado/pistes.json   → PisteDefinition[]
public/assets/mountains/el-colorado/lifts.json    → LiftDefinition[] (paths reamostrados a 14 m)
public/assets/mountains/el-colorado/gameplay.json → spawns + regions + signs
```

Manifest-first: as entradas vivem em `elColoradoManifest` (src/assets).

**Atributo de groom (P10):** TERRAIN_GAME carrega o UV map `groom`
(exportado como TEXCOORD_0; `u` = peso de pista groomada 0..1, 1 no miolo,
falloff suave na borda), derivado das curvas PISTE_* (largura semântica
+12 m, smoothstep 0,6→1,0). O runtime o consome como atributo `groomW`
(src/render/mountain/SnowMaterial.ts) — corduroy/neve compactada dentro,
neve natural fora. Nunca é derivado da centerline em runtime.

## Convenções no Blender

- **Collections:** `EL_COLORADO/{TERRAIN,PISTES,LIFTS,GAMEPLAY,BLOCKOUT,RESORT_DRESSING,REFERENCES}`.
  A exportação do GLB é por collection (TERRAIN+BLOCKOUT+RESORT_DRESSING,
  meshes) — objetos sob `REFERENCES` nunca exportam (checado no validator).
- **Nomes = ids:** `PISTE_<id>`, `LIFT_<id>`, `RUN_START_*`, `RUN_FINISH_*`,
  `LIFT_BOARD_*`, `LIFT_EXIT_*`, `LIFT_BOTTOM_*`, `LIFT_TOP_*`, `SPAWN_*`, `SIGN_*`;
  dressing `SAFETY_*/SNOWFENCE_*/MARKERS_*/QUEUE_*/OPENEDGE_*` com props
  `style|spacing|height(|difficulty)`; bake visual como `DRESS_*`.
- **Referências (nunca exportam):** frames `REF_FRAME_*`, câmeras `REF_APP3D_*`
  e `CAM_map_*`, âncoras `REF_ANCHOR_*`, sob `REFERENCES/{APP3D,GOPRO,TRAIL_MAPS,LANDMARKS}`.
- **Curvas 3D POLY:** pistas top→bottom; lifts bottom→top (assentadas por
  `seat_el_colorado.py`: clamp 2,5 m, folga ≥ 6 m; validator exige ≥ 4 m nos
  pontos reamostrados a 14 m — mesmo passo do exporter).
- **Custom properties:** pista `difficulty|width|start_region|display_label`;
  lift `type|speed_mps|seat_drop_m|display_name|bottom_station|top_station|boarding|exit_spawn`;
  regiões `radius` e, em `RUN_START_*`, `finish_region_ids` (ids das `RUN_FINISH_*`
  que podem concluir a corrida — P12.1 B; o loader normaliza e o RunSystem
  exige a associação); saídas/spawns `yaw_deg`; placas `label|difficulty|yaw_deg`.
- **Unidades:** 1 unidade = 1 m. Z-up no Blender; **+Y = descida (sul)**.

## Conversão de eixos (fronteira exportador/loader, ADR-020)

Os JSONs saem em coordenadas Blender (`coordinate_system: "blender-z-up"`) e o
`MountainLoader` converte: `(x, y, z)_blender → (x, y=z, z=−y)_runtime` — a
mesma que o glTF aplica dentro do .glb, de modo que metadata e mesh caem no
mesmo mundo Y-up. Descida = −Z no runtime. Yaw (0° = descida) passa inalterado.

## Ids

Normalização determinística no loader: `LIFT_la_liebre` → `lift-la-liebre`
(lowercase, `_`→`-`). Sessão/telemetria/replays referenciam ids normalizados.
Autoria NÃO muda ids: mover objetos é livre; renomear, não (§41).

## Regras invioláveis

1. **A malha não contém regras** — só os JSONs e curvas/empties.
2. **Um mundo.** terrain.glb inteiro; sem "scene por pista".
3. **Visual = física:** o collider trimesh é construído dos MESMOS buffers
   extraídos de TERRAIN_GAME (ADR-019). TERRAIN_SKIRT/BLOCKOUT/DRESS_* nunca
   colidem.
4. **Gerado não se edita:** os arquivos em public/ levam README e são
   regenerados pelo exporter.
5. **Validação dura:** `validate_el_colorado.py` falha o pipeline em qualquer
   violação (props, ganho de lift ≥ 20 m, folga de cabo ≥ 4 m, z-vs-terreno
   por triângulo/BVH, duplicatas, transform não-finita, triângulos
   degenerados/quase-verticais, vazamento de referência no export).
   Flats em pista são permitidos (§20): exigência é drop ≥ −20 m, sem nota
   mínima.
