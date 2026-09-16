# el_colorado.blend (fonte autoritativa — desde o P9.5)

A partir do P9.5, este .blend editado à mão é a **fonte da verdade** do El
Colorado: forma do terreno, curvas de pista/lift, estações, empties de
gameplay e curvas de dressing. Valide e exporte SEMPRE a partir dele:

```sh
BLENDER=/Applications/Blender.app/Contents/MacOS/Blender
$BLENDER --background assets/mountains/el-colorado/source/el_colorado.blend \
  --python tools/blender/validate_el_colorado.py
$BLENDER --background assets/mountains/el-colorado/source/el_colorado.blend \
  --python tools/blender/export_el_colorado.py
```

O bootstrap procedural (tools/blender/create_el_colorado_blockout.py +
el_colorado_layout.py) está **congelado**: é ferramenta histórica de
regeneração do blockout P9 e NÃO reproduz o trabalho manual posterior. Por
segurança, recusa rodar sobre o .blend existente sem `-- --force-rebuild`.

Regras do contrato: docs/MOUNTAIN_BLENDER_CONTRACT.md. Referências visuais
(frames dos vídeos, câmeras, âncoras) vivem em `EL_COLORADO/REFERENCES` e
nunca exportam.
