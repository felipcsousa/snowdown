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
