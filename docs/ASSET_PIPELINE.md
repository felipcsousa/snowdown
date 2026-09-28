# Pipeline de assets

## Princípios

- **Manifest-first:** todo asset baixável é declarado em
  `src/assets/AssetManifest.ts` (`id`, `type`, `url`). Nada carrega asset por
  caminho solto; loading permanece observável e progressivo.
- **Formato:** GLB/glTF para modelos; texturas comuns hoje, comprimidas
  (KTX2/BasisU) quando o pipeline estiver pronto.
- **WebGL2 é o baseline**; nada aqui pode exigir WebGPU.

## Componentes

- `AssetManager` — carrega e cacheia por `id`; expõe `loadAll(onProgress)`
  (batch, falha aborta) e `load(entry)` (um asset, cache por id — P12.1 D).
  Loaders por tipo são injetáveis para teste.
- `createSingleFlightLoader` (P12.1 D) — warm-up do menu e início da partida
  compartilham UMA operação por recurso (sem cargas concorrentes duplicadas);
  rejeição limpa o cache para uma tentativa posterior refazer.
- `loadCharacterByPriority` (P12.1 D) — personagem por prioridade: rigged
  (skinned) → morphs de pose (preStanced) → rígido; alternativas só são
  baixadas se a anterior falhar (caminho feliz = 1 fetch); falhas são
  warnadas, nunca silenciosas; falha total mantém o avatar primitivo.
- Manifest bootstrap está vazio: a cena inicial é 100% procedural.

## Plano de evolução

1. **Cena de montanha** (heightfield → trimesh) gerada em build time ou
   carregada como GLB; decidir com dados de tamanho.
2. **Progressivo:** carregar primeiro colisão/terreno, depois visuais de
   alta densidade (decoração, props), depois áudio.
3. **Compressão:** Draco/meshopt para malhas, KTX2 para texturas; importar
   loaders correspondentes no `AssetManager` (compatível com a interface
   atual).
4. **Cache HTTP:** versionar assets por hash no nome do arquivo.
5. **Validação:** script de lint de manifest (arquivo existe, tamanho sob
   budget) antes do build.

## Regras

- O render consome assets somente via `AssetManager`; nunca fetch direto em
  componentes de gameplay.
- Assets não carregam regras: metadados de gameplay (ex.: score de um pickup)
  vêm de dados da simulação, não do glTF.

## Estado P9 (El Colorado)

- `AssetType` ganhou `json` (mountain metadata); `LoadedAsset` = Group | Texture | JsonAsset.
- `elColoradoManifest`: terrain.glb (5,8 MB) + 3 JSONs (~44 KB) de
  `public/assets/mountains/el-colorado/` (gerados do Blender — não editar).
- O mundo El Colorado carrega por esse manifesto no boot do jogo
  (`#graybox` mantém a cena 100% procedural para regressão).
- Draco/meshopt/KTX2 continuam fora do escopo; GLB atual está sob budget
  (5,8 MB one-shot, sem streaming — medido em PERFORMANCE.md).

## Estado P14 (PinePeak + rider)

- `pinepeakLibraryManifest`: `assets/pinepeak/pinepeak-library.glb`, gerado por
  `blender -b -P tools/blender/build_pinepeak_library.py` (fonte:
  `assets/pinepeak/pinepeak_library.blend`). Templates por nome
  (`PINE_A/B/FAR`, `LIFT_CHAIR/TOWER_HEAD/TERMINAL/BULLWHEEL`); pinheiros com
  `COLOR_0` linear. O mundo monta nos fallbacks procedurais e troca quando o
  GLB chega (`PinePeakWorldVisuals.applyLibrary`); falha = warn + fallback.
- `explorer-rigged.glb` é regerado por
  `blender -b assets/characters/explorer_rigged.blend -P tools/blender/animate_rider.py`
  (clips em NLA → uma animação glTF por clip). Os nomes dos clips são o
  contrato com `src/render/objects/riderAnimation.ts` (`RIDER_CLIPS`).
- `AssetManager` anexa `gltf.animations` ao `scene` retornado.

## Estado P17 (prancha + lifts)

- `snowboardManifest`: `assets/characters/snowboard.glb`, gerado por
  `blender -b --factory-startup -P tools/blender/build_snowboard.py` (fonte:
  `assets/characters/snowboard.blend`). Objetos `BOARD` (deck ao longo de Z,
  topo em y = 0, materiais `B_TOP/B_GRAPHIC/B_BASE/B_EDGE`) e `BINDING`
  (origem sob o centro da bota, highback para +X). O avatar clona o deck e
  posiciona uma binding por bota; a multidão da vila instancia o deck
  separando `B_TOP` (tingido por instância) do resto.
- `LIFT_CHAIR` e `LIFT_TERMINAL` (build_pinepeak_library.py) ganharam
  almofadas chanfradas (`soft_box`), carro do grip com rodas, nariz de vidro,
  nervuras e sala de motor; mesmos frames/origens de antes.

## Estado P21 (linguagem da montanha)

- Biblioteca modular `tools/blender/build_park_library.py` →
  `public/assets/pinepeak/park-library.glb` (fonte:
  `assets/pinepeak/park_library.blend`). Rode headless:
  `/Applications/Blender.app/Contents/MacOS/Blender -b -P tools/blender/build_park_library.py`
  (o script apaga a cena antes de construir — não rode numa sessão
  interativa com outro `.blend` aberto).
- Templates: `PARK_SIGN`, `START_BOARD`, `START_GATE`, `FINISH_ARCH`,
  `BARRIER`, `TIMING_HUT`, `FENCE`/`FLAG`/`MARKER` (+ `_LOD1`),
  `SNOWBANK_A/B/C` (+ `_LOD1`, vertex color). Materiais nomeados: `PARK_*`
  (laranja/azul ganham leve emissivo em runtime), `FLAG` (tingido por
  instância), `FACE` = painel com UV que o runtime pinta com canvas
  (`languageFaces.ts`; UV glTF → `flipY = false`).
- Carregamento opcional e separado (`parkLibraryManifest`): se falhar, o
  mundo mantém os pórticos procedurais e nada mais é afetado.
- Posicionamento é regra, não mão: `mountainLanguage.ts` (puro, testado —
  orientação dos painéis inclusa); instanciação/LOD em
  `mountainLanguageMesh.ts` (estáticos assados por material, numerosos
  instanciados com troca near/far a 150 m e corte a 1,1 km).
