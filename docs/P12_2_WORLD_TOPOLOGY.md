# P12.2 — Fase A: Mapa Técnico da Topologia do DREAM

> Documento de design ANTES da modelagem (exigência do milestone). Tudo aqui
> é derivado do código atual (`src/simulation/mountain/dream/dreamMountain.ts`,
> HEAD `10d6bbb`) e das referências aprovadas (`.dream-loop/target.png` +
> trail map). Coordenadas em **runtime Y-up, descida −Z** (as mesmas do jogo);
> o Blender recebe o espelho Z-up (`y_blender = −z_runtime`) na exportação.

## 1. Estado atual (extraído do código, não inventado)

### 1.1 Dimensões do mundo

| Grandeza | Valor | Fonte |
|---|---|---|
| Footprint jogável | x ∈ [−1100, +1100], z ∈ [+200, −4900] | `DREAM.halfExtent`, grid `buildDreamTerrain` |
| Resolução da malha | 8 m uniforme (276 × 614 = 169.464 verts) | `buildDreamTerrain` |
| Summit | ~1440 m no domo (z ≈ +80); plaza de largada 1414 m (z = −20) | `profile()` |
| Queda principal | 16,7° constante de z = 0 → −4000 (220 m) | `profile()` |
| Runout | concavo 600 m, de 220 m → ~130 m | `profile()` |
| Pad da vila | plano y = 150, x ∈ [−490, +370] + feather 210, z ∈ [−4000, −4600] | `BASE_PAD` |
| Horizonte atual | anel procedural `DREAM_PEAKS` r = 3000 (fita de crista) + cilindro skirt | `buildDreamPeaks` |

### 1.2 Diagnóstico geográfico (o problema da P12.2)

1. **Ilha artificial**: a malha termina em penhasco seco nos quatro lados
   (x = ±1100, z = +200, z = −4900); o que existe além é um cilindro skirt e
   uma fita de picos a 3 km — a transição jogável→distante é visível.
2. **Vale-corredor, não montanha**: a função de altura é um vale em U
   (termo parabólico `−0,00015·offset²`) com 3 gausianas de crista secundária;
   falta massa de montanha legível, silhueta angular e continuidade para o
   horizonte.
3. **Borda da vila aberta ao sul**: o pad termina e o grid desce — a vila não
   lê como fundo de bacia.
4. **Circuito do MIRADOR dependente de travessia longa**: o fim do Mirador
   (660, −4020) drena para o pad, mas a travessia até um embarque cruza ~1 km
   do pad (skate). Funcional, mas o corredor leste precisa de continuidade de
   declive para não virar empurrar-prancha.

### 1.3 Ativos semânticos atuais (PRESERVADOS — ids não mudam)

Pistas (5):

| id | nome | nível | largura | cabeceira (x, z) | fim (x, z) |
|---|---|---|---|---|---|
| `dream-main` | DREAM S | blue | 44 | (0, 0) | (0, −4400) |
| `dream-village` | VILLAGE RUN | blue | 26 | (−70+centerX, −1600) | reencontra o S em −2350 |
| `dream-pinguino` | PINGUINO-ZORROS | green | 28 | (−349, −400) | (−285, −4000) |
| `dream-zorros` | ZORROS | green | 26 | (−560, −500) | (−480, −4300) |
| `dream-mirador` | MIRADOR | green | 30 | (580, −500) | (660, −4000) |

Lifts (3, montantes retos nos ombros):

| id | nome | x | bottom (z) | top (z) | ganho |
|---|---|---|---|---|---|
| `dream-chair` | SUMMIT EXPRESS | −195 | −4460 | +40 | 1350 m |
| `dream-chair-2` | VILLAGE PLATEAU | +430 | −2620 | −240 | 714 m |
| `dream-chair-3` | PINGUINO EXPRESS | −420 | −3960 | −440 | 1056 m |

Regiões: 4 `run-start` (main/pinguino/zorros/mirador, cada um com
`finishRegionIds` → seu finish), 4 `run-finish`, 3 `lift-boarding`
(r = 24 nos pés dos lifts), 4 spawns (plaza do summit + 3 exits).

## 2. Topologia-alvo

### 2.1 Camadas formais (separação exigida pelo milestone)

| Camada | Objetos no .blend | Exporta? | Colide? |
|---|---|---|---|
| **Jogável** | `TERRAIN_GAME` (malha única, groom assado + UV `groom`) | sim (GLB) | sim (trimesh ADR-019) |
| **Barreira natural** | parte da PRÓPRIA `TERRAIN_GAME` (cristas/paredões da mesma malha) | sim | sim |
| **Fechamento inferior** | `TERRAIN_SKIRT` (saia abraçando a borda jogável) | sim | não |
| **Distante** | `DREAM_NEAR` + `DREAM_FAR` (cordilheiras de horizonte) | sim | nunca |

Nenhuma parede invisível: as bordas jogáveis são cristas/paredões da mesma
superfície que renderiza e colide. Recuperação: encostas externas íngremes
desaguam em vales visuais na base das paredes — o jogador que passar de
longe é devolvido por declive (ver §2.4).

### 2.2 Elementos geográficos (maciço, cristas, vales, bacia)

Os modificadores somam-se ao terreno base extraído (§3). Coordenadas (x, z)
runtime; alturas são topos aproximados pós-modificador.

1. **Maciço principal (N)** — o domo do summit ganha ombros e uma lomba de
   fechamento norte: crista transversal em z ≈ +140, do oeste (−700, +140,
   ~1490 m) ao leste (+800, +140, ~1500 m), passando por trás da plaza
   (~1520 m no eixo). Fecha a vista para o norte e ancora o "topo do mundo".
2. **Crista oeste (espinha dorsal)** — de (−750, −200, ~1350 m) correndo ao
   sul até (−620, −4750, ~230 m), com 3 cumes legíveis:
   CW1 (−820, −900, ~1210 m), CW2 (−860, −2000, ~1010 m), CW3 (−780, −3100,
   ~760 m). Face leste = encostas de bowls off-piste; face oeste = parede
   rochosa contínua caindo para o vale ocidental (x < −950).
3. **Crista leste** — de (+820, −300, ~1300 m) ao sul até (+700, −4700, ~240 m),
   cumes CE1 (+900, −800, ~1160 m), CE2 (+940, −1900, ~940 m), CE3 (+860,
   −2900, ~690 m). Face oeste olha as lanes (Mirador corre no seu flanco);
   face leste = parede externa.
4. **Vales/bacias intermediárias** — bowls off-piste entre lanes e cristas:
   bowl oeste (centro ≈ (−650, −1900)), bowl leste (≈ (+780, −2100)), anfiteatro
   central sob o S. Bancos (shelves) suaves em z ≈ −1500 (lado leste, sob o
   VILLAGE PLATEAU) e z ≈ −2600 (lado oeste, cabeceira do bowl).
5. **Bacia da vila (S)** — morena transversal em z ≈ −4780 crista ~90 m acima
   do pad (y ≈ 240 no eixo, x ∈ [−650, +650]), conectando-se às encostas E/W;
   o pad (y = 150) fica no fundo da bacia. Atrás da morena o terreno desce
   (visual) para o sul distante.
6. **Paredões rochosos externos** — as faces exteriores das cristas W/E e da
   morena S ganham inclinação > 40° (rocha no material por normal) com queda
   de 120–200 m até o nível dos vales visuais dentro do footprint.

### 2.3 Cordilheira distante (visual-only)

- `DREAM_NEAR`: anel de 6 maciços com cols, r ≈ 2600–3800 (centro z ≈ −2300),
  topos +650…+1150 m sobre o horizonte local, malha low-poly angular
  (~72 segmentos, normais duras), lida por `HorizonMaterial` (camada nova
  `DREAM_NEAR`).
- `DREAM_FAR`: cordilheira fantasma r ≈ 5200–6600, topos +1000…+1600 m,
  ~60 segmentos, mais pálida (haze alto). Sem colisão, sem groom, nunca
  exportam como collider.

### 2.4 Regras de fechamento e recuperação

- A borda jogável é o alinhamento de cumes (§2.2-2/3/5): para SAIR do resort
  seria preciso subir encosta de 25°+ — a física desencaja.
- Recuperação: nas poucas reentrâncias (portões de vales visuais), o terreno
  externo desce continuamente até a base da parede, e a saia/horizonte fecha a
  leitura — sem bolsões de beco-sem-saída planos.

## 3. Base de extração (Blender First sem descartar o procedural)

1. `tools/blender/dream_layout.py` — port EXATO de `dreamHeight`/centerlines/
   grooming weights para Python (dados puros, sem bpy), + constantes da
   geografia-alvo (§2.2) + séries de validação.
2. Validação cruzada: teste TS (`dreamBootstrap.test.ts`) compara `dreamHeight`
   contra amostras emitidas pelo port Python (tolerância 1e-6 m) — o port é
   prova da extração, e o bootstrap procedural fica CONGELADO
   (padrão ADR-021 do El Colorado).
3. `tools/blender/create_dream_terrain.py` — constrói `dream.blend`
   determinístico: `TERRAIN_GAME` (grid 8 m + modificadores de geografia + groom
   das 5 pistas + UV `groom`), curvas `PISTE_*` (5), `LIFT_*` (3),
   empties de gameplay (com `finish_region_ids`), estações, placas,
   `TERRAIN_SKIRT`, `DREAM_NEAR`, `DREAM_FAR`, coleção `REFERENCES` com
   câmeras das 4 capturas. Recusa sobrescrever sem `--force-rebuild`.
4. Edição autoral subsequente É o .blend salvo (silhuetas, cristas, bacia) —
   re-seat → validate → export a cada passada.

## 4. Grafo de conectividade (Fase B) — circuitos exigidos

Grafo dirigido (nós = regiões/spawns; arestas = deslocamento do jogador):

```text
spawn-summit-plaza ─┬→ RUN_START_main ──→ [S] ──→ RUN_FINISH_main ─┐
                    │        └→ [VILLAGE RUN] ──→ RUN_FINISH_main ┤
                    ├→ (travessia oeste) → RUN_START_pinguino → [PINGUINO] → FINISH_pinguino ─┐
                    ├→ (travessia oeste) → RUN_START_zorros  → [ZORROS]  → FINISH_zorros  ─┤
                    └→ exit-2 → RUN_START_mirador → [MIRADOR] → FINISH_mirador ─────────────┤
                                                                                             │
   pad (skate, plano) ←──── todos os finishes drenam para a bacia ──────────────────────────┘
   pad → LIFT_BOARD_summit (−195,−4460) · LIFT_BOARD_pinguino (−420,−3960) · LIFT_BOARD_village (430,−2620)*
   lifts → exits → cabeceiras (fecha o circuito para as 5 pistas)
```

\* O Village Plateau embarca no banco leste (z ≈ −2620) — alcançável
descendo o Mirador/leste; o circuito completo do Mirador usa o Summit Express
no pad. Corredor leste de conexão (FINISH_mirador → pad): descida contínua de
~70 m de desnível ao longo de ~450 m, sem degrau (§2.2-4).

Testes (Fase B/F): para CADA pista, um circuito completo no grafo
`start → (descida na centerline) → finish → (corredor com declive ≤ skate)
→ boarding → lift → exit → (descida) → start`, verificado por (a) geometria
estática no grafo e (b) descida física real na GLB (Rapier).

## 5. Ancoragens e contratos de exportação

- Mesmos nomes/props do contrato P9/P9.5 (`docs/MOUNTAIN_BLENDER_CONTRACT.md`):
  `PISTE_<id>`, `LIFT_<id>`, `RUN_START_*` (com `finish_region_ids`),
  `RUN_FINISH_*`, `LIFT_BOARD_*`, `LIFT_EXIT_*`, `LIFT_BOTTOM_*`, `LIFT_TOP_*`,
  `SPAWN_*`, `SIGN_*`; coleções `DREAM/{TERRAIN,PISTES,LIFTS,GAMEPLAY,
  HORIZON,REFERENCES}`.
- `terrain.glb` = `TERRAIN_GAME` + `TERRAIN_SKIRT` + `DREAM_NEAR` +
  `DREAM_FAR` (todos visual exceto TERRAIN_GAME que também colide).
- UV `groom` (TEXCOORD_0.u): peso 0..1, largura semântica +12 m,
  smoothstep 0,6→1,0 — idêntico ao contrato do El Colorado.
- Loader/validação: `MountainLoader` (ADR-020) sem mudanças de contrato;
  `validate_dream.py` espelha as checagens do El Colorado (ganho de lift,
  folga de cabo, z-vs-terreno BVH, vazamento de REFERENCES, degenerados).
- `dreamHeight` deixa de definir forma em runtime (vira fixture do bootstrap
  congelado); o runtime passa a consumir GLB+JSONs pelo `MountainBundle`.

## 6. O que NÃO muda nesta fase

- Física (parâmetros), ids semânticos, 5 pistas, 3 lifts, estética de assets
  (vila/biblioteca permanecem placeholders instanciados), sem Tripo, sem
  personagens, sem árvores definitivas, sem rochas decorativas.
