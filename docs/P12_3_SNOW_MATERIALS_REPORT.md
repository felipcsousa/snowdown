# P12.3 — Snow & Surface Materials (Dream Loop) — Relatório

Data: 2026-09-18 · Branch: `p12.3-snow-materials` (base = main `00aa149`) · **Sem merge/push** (decisão do coordenador).

Método: **Blender primeiro, Three.js depois** — biblioteca de materiais desenvolvida no Blender 5.2 (EEvee) sobre o GLB real do DREAM (`assets/mountains/dream/source/dream_materials.blend`), parâmetros portados para o `SnowMaterial`, e loop dream-loop Pro com 6 cenas determinísticas (A–F) + strip de descida (B1–B8), capturas reais no navegador (agent-browser, `capture-p123.py`) e **crítico independente** (subagente judge, contexto fresco, rubrica 4 eixos /10).

## 1. Auditoria inicial (baseline)

| Gate | Resultado |
|---|---|
| `npm run typecheck` | ✅ 0 erros |
| `npm run lint` | ✅ 0 erros |
| `npx vitest run` | ✅ 51 arquivos / 305 testes |
| `npm run build` | ✅ (warning pré-existente de chunk) |

P12.1/P12.2/P12.4 integradas no HEAD `00aa149`. `TerrainMesh.ts` confirmado como caminho legado do graybox (não é o pipeline vivo); o pipeline real é `MeshTerrain.ts` → `SnowMaterial.ts`. Baseline visual: `.dream-loop/p123-base/` (6 cenas). Atributos existentes: `groomW` (UV do Blender), `groomBlend`, `color` (rampa de altitude + rocha por inclinação).

## 2. Look dev Blender (deliverable 1)

`tools/blender/dream_materials_lookdev.py` roda sobre a cena aprovada da P12.4 (`dream_lookdev.blend` — sol/mundo/exposição reutilizados; luz do look dev contrastada só para julgar materiais) e salva **`assets/mountains/dream/source/dream_materials.blend`**.

No TERRAIN_GAME real (geometria intocada):
- **UV `piste_dir`** — direção unitária de percurso do segmento de centerline mais próximo (janela ±2 pontos, diferença central);
- **`matmask`** — atributo de cor (r=groom, b=blend rocha) para a transição;
- 5 materiais por face: `SNOW_GROOMED`, `SNOW_NATURAL`, `SNOW_COMPACT`, `ROCK`, `TRANSITION`.

**Descoberta chave (validada em 3 iterações):** corduroy com fase em metros laterais assinados sofre aliasing entre vértices de 8 m (≈13 períodos de 0,6 m entre vizinhos → lama). O campo correto é **`fase = dot(P.xz, perp(direção))` com direção interpolada por vértice** — C0 contínuo, acompanha o traçado, espaçamento métrico. É exatamente o que o shader Three.js usa.

Parâmetros aprovados (`.dream-loop/materials-r3/params.json`):

| Material | Parâmetros |
|---|---|
| SNOW_GROOMED | listras 0,6 m (2º harmônico 0,25), albedo ±8%, roughness 0,60∓0,10, bump 0,4/0,05 |
| SNOW_NATURAL | albedo 0,951/0,965/0,995, ruído alongado ao vento (0,02/0,004/0,012), roughness 0,82+0,12 |
| SNOW_COMPACT | albedo 0,928/0,941/0,972, roughness 0,52, núcleo de tráfego ±7 m |
| ROCK | cinza frio 0,352/0,364/0,407, ruído 0,12, roughness 0,88, limiar nz 0,62 banda 0,08 |
| TRANSITION | mistura neve↔rocha pelo matmask.b + ruído 0,25 |

Renders aprovados por cena: `.dream-loop/materials-r3/` (as iterações r0–r2 e os rounds intermediários p123-r1–r3 foram removidos no pruning pós-milestone; o antes/depois `p123-base/` ↔ `p123-r4/` e os veredictos `judge-p123-r*.md` preservam o histórico).

## 3. Implementação Three.js

### Corduroy alinhado à pista (prioridade máxima)
- **`MeshTerrain.ts`**: bake por vértice do atributo `pisteDir` (vec2) — tangente COM JANELA ±2 pontos (diferença central) das centerlines de `definition.pistes` + **média IDW das 4 amostras mais próximas** (peso `1/(d²+64)`). O IDW elimina singularidades: nearest-only vira "sunburst"/chevrons onde segmentos/pistas se encontram (achado por probe em r2, confirmado pelo judge r1 como "chevron seams").
- **`SnowMaterial.ts`**: `fase = dot(vWorldPos.xz, perp(vPisteDir)) * 10.47` (passo de 0,6 m), 2º harmônico, **AA em dois níveis** — albedo com rampa larga (footprint 5,5) para sobreviver a rasantes, normal-tilt do sulco (−cos·freq·0,02·peso) com rampa curta — `camFade` 60–220 m, `lane` suavizado 0,62–0,98, faixas de tráfego alinhadas à pista (freq 0,9).

### Estabilidade / anti-moiré
Dois níveis de AA (acima), fade progressivo sem bordas duras, ruído ancorado no mundo. Judge r4: sem shimmer/moiré novo no strip B1–B8; pop-in e dead-zone de r1 eliminados (rampa gradual).

### Off-piste (neve natural)
Sastrugi de vento: duas oitavas anisotrópicas (λ≈3,9 m cross / 12,6 m along + camada 4×), albedo ±5%, roughness 0,88+0,15·offTex, **relevo de normal por diferença central** da ondulação no eixo cross-wind (0,65·fade). Groom suprime tudo nas pistas.

### Transições
A mesma `lane` (0,62–0,98 sobre `groomBlend`) modula albedo/roughness/corduroy; sastrugi e facetas entram de fora; sem costuras retas (feather de 16 m geométrico intacto).

### Rochas
- Face íngreme (shader): máscara `smoothstep(0.7,0.48,wN.y)` × ruído 0,055 (metade da frequência = manchas maiores), cor fria `vec3(0.325,0.336,0.375)` (era marrom quente).
- Props instanciados (`terrainProps.ts`): cor 0x676c76 (era 0x554437) + `instanceColor` com variação determinística 0,82–1,12 por instância. **Geometria intocada** (restrição do milestone).

### Facetas de meio-alcance (handoff P12.4 §1)
`stableFacet = smoothstep(0.14, 0.7, pxWorld) · 0.65 · gate(40–100 m)` — facetamento estendido para onde um pixel cobre mundo suficiente para flips por face serem estáveis (triângulos grandes não geram moiré). Pistas permanecem lisas (máscara `1−vGroomBlend`).

### Tint azul da sombra (handoff P12.4 §2)
`indirectDiffuse` ajustado para `vec3(0.90, 0.95, 1.16)` (era 0,92/0,955/1,13).

## 4. Dream Loop — histórico de avaliação

Cenas: **A** groomed close-up · **B1–B8** chase durante descida real · **C** borda da pista · **D** off-piste · **E** flank rochoso do cone · **F** overview. Capturas por `capture-p123.py` (poses registradas nos JSONs ao lado dos PNGs).

| Round | Judge | A/B/C/D/E/F principais | Mudança |
|---|---|---|---|
| base | — | corduroy fraco/diagonal, off-piste = pista, rochas marrons | baseline |
| r1 | **7,5/10** | listras corretas em A/B7/B8; dead-zone B3–B5; chevrons; D liso; stipple B1 | pisteDir + fase direcional, 2 níveis de AA, sastrugi v1, IDW depois do probe |
| r3 | **8,75/10** | chevrons/pop-in GONE (B7/B8), D texturizado, B3–B5 melhor mas suave; E no teto da geometria | janela ±2 + IDW, sastrugi com normal, rochas frias/manchas, stableFacet 0,65 |
| r4 | **9,5/10 — SHIP, sem regressão** | B4/B5 com listras onde r3 era branco; D com swell de vento; sem shimmer novo | contraste médio (fade 60–220), sastrugi ±5%/0,65 |

Veredictos completos: `.dream-loop/judge-p123-*.md` (transcritos nas respostas dos subagentes). Veredicto final r4: "SHIP — all three named gaps closed with zero regressions".

## 5. Performance

Método comparável P12.4: custo de `ren.render()` em janela de automação (rAF suspenso), mesma via de captura antes/depois; GPU não instrumentada.

| Grupo | base | r4 | Delta |
|---|---|---|---|
| Solo (A/C/D/E/F) | 0,43–0,98 ms | 0,44–1,07 ms | +1% a +9% |
| Descida (B1–B8) | 1,36–1,48 ms | 1,35–2,11 ms | +13% a +50% |
| Pior caso absoluto | 1,48 ms | **2,11 ms** (B5) | ≈12% do frame de 16,7 ms |

O pior caso r4 (2,11 ms) fica abaixo do pior caso P12.4 (2,33 ms, cenário E/sombras). Folga > 7× no orçamento de 60 FPS; o custo extra vem das oitavas de sastrugi + pxWorld no campo próximo, pagas só onde a câmera está.

**Boot** (mesmo método, wall-time clique→renderer, inclui overhead de polling do CLI): main 2,60 s vs branch 2,92 s → bake `pisteDir` custa ≈0,3 s (26k vértices groomed × varredura de 9 buckets IDW).

**FPS de janela visível**: não medido nesta sessão — o compositor suspende rAF em janela em segundo plano (limitação conhecida, `.dream-loop/validate-cell.md`); referência P12.2 no mesmo pipeline: p50 16,7 ms / 59,2–60 FPS visível. O render ms por cena acima é a medida comparável.

## 6. Testes de regressão (deliverable 8)

`tests/meshTerrainPisteDir.test.ts` (4 testes): atributo existe com itemSize 2 e contagem de vértices correta; direções unitárias nos vértices groomed; alinhamento com a tangente das centerlines (dot ≥ 0,7 — a janela ±2 + IDW permitem rotação local, nunca cruzar o traçado); off-piste preserva o default (1,0) escondido pela máscara.

Suíte final: **52 arquivos / 309 testes ✅**, typecheck ✅, lint ✅, build ✅ (365 ms, warning de chunk pré-existente). Smoke navegador: r4 capturado nas 6 cenas + strip.

## 7. Restrições (§12) — conformidade

Sem Tripo AI · sem novos modelos 3D · topologia da montanha intocada · pistas/teleféricos/colliders/física/câmera/iluminação (P12.4) intocados · sem deformação de neve · sem clima · sem refatoração da arquitetura de render. O GLB do jogo **não foi re-exportado** (divergência GLB↔blend evitada); o blend de materiais é um artefato de look dev separado.

## 8. Limitações e handoff

1. **Props de rocha à distância** (E/F): leem como pontilhado no overview — o tamanho/cluster é GEOMETRIA congelada pelo milestone; material já frio. Se um futuro milestone permitir, aumentar escala/clusterização do `scatterRocks` resolve.
2. **Horizonte distante** (F): as cristas DREAM_NEAR/FAR usam `HorizonMaterial` (P12.4) — facetas visíveis nas cordilheiras do alvo dependem desse material, fora do escopo P12.3.
3. **Árvores**: judge notou verde "pálido" nos frames B — nenhum caminho de material toca os pinos (`scatterPines` usa próprio material); não-reproduzido como regressão; investigação exigiria milestone de props.
4. **env ~0 no terreno** (handoff P12.4 §3): não endereçado — a sonda da P12.4 já mostrava contribuição ~0 e o look aprovado não depende dele; documentado para decisão do coordenador.
5. **Filtro de sombra** (handoff P12.4 §4): permanece decisão conjunta — nenhuma troca de `shadowMap.type` foi feita.
6. **Física/corduroy**: o efeito é 100% shading (albedo+roughness+normal-tilt); zero alteração em geometria/colisores.

## 9. Arquivos

- `src/render/mountain/SnowMaterial.ts` — material refinado (corduroy direcional, sastrugi, rochas frias, stableFacet, tint)
- `src/render/mountain/MeshTerrain.ts` — bake `pisteDir` (janela+IDW), grid de amostras com tangentes
- `src/render/mountain/terrainProps.ts` — material/tint das rochas instanciadas
- `tools/blender/dream_materials_lookdev.py` + `assets/mountains/dream/source/dream_materials.blend`
- `tests/meshTerrainPisteDir.test.ts`
- `.dream-loop/capture-p123.py`, `p123-base/` ↔ `p123-r4/` (antes/depois), `materials-r3/` (look dev aprovado + params.json), `judge-p123-r{1,3,4}.md`
