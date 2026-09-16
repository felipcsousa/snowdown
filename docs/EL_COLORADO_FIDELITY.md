# EL COLORADO — FIDELITY PASS (P9.5)

Documento vivo do P9.5: processo de referência, auditoria ANTES da escultura,
decisões por setor, resultados e incertezas. Estrutura segue §54 do milestone.

---

## 1. PROCESSO DE REFERÊNCIA

### Vídeos e seleção

| Fonte | Arquivo | Uso |
|---|---|---|
| app3d | `reference/trail_map_app_3d.mp4` (45 s, 392×850) | FORMA macro do terreno (silhueta, cristas, bowls, paralaxe) |
| gopro | `reference/gopro_pinguino_zorros.mp4` (434 s, 1080p) | ESCALA local e linguagem de pista (largura, cercas, torres) |
| mapas | `reference/trail_map_*.png` | TOPOLOGIA (numeração, dificuldade, ramificações) — nunca como mapa métrico |

- Contact sheets gerados por `tools/blender/reference/extract_references.py sheets`
  (app3d 1 frame/3 s; GoPro 1 frame/4 s em 2 sheets).
- Seleção MANUAL: **18 frames app3d + 12 GoPro** registrados em
  `tools/blender/reference/el_colorado_reference_manifest.json`
  (`id, source, timestamp, sector, purpose[], confidence`).
- Frames extraídos em `reference/frames/{app3d,gopro}/` (local/gitignored);
  regenerar com `extract_references.py select`.
- No .blend: `REFERENCES/{APP3D,GOPRO,TRAIL_MAPS,LANDMARKS}`; frames como
  image empties `REF_FRAME_*` (hide_render); câmeras `REF_APP3D_*` (8) com o
  frame de referência como background; âncoras `REF_ANCHOR_*` (13) presas a
  landmarks (summit, estações, mirador, bases, portais).
- Regra de conflito: TRAIL MAP para topologia, APP 3D para forma de terreno (§18).

### Método de trabalho

Loop MCP Blender: screenshot/render clay ↔ frame de referência → edição bpy →
validar → salvar → exportar. Playtest browser por passada de setor. Material
`DIAG_clay` + sol reduzido para leitura de forma (§29; versão final do
workspace diagnóstico na Parte D).

---

## 2. AUDITORIA ANTES DA ESCULPTURA (§10 — estado P9, 2026-09-15)

Evidência: `dev-captures/p9.5/audit-2-overview-F5.png` (runtime), renders clay
por `REF_APP3D_*`, frames app3d, trail maps. Terreno P9: grade 16 m, 100k tris,
relevo 909 m, 4,0 × 3,2 km.

| Setor | Veredito | Sintomas |
|---|---|---|
| **A. Silhueta do summit** | **WRONG** | Cônico/simétrico: 3 bolhas de gaussiana legíveis (F5); referência = maciço amplo com crista oeste + ombro leste distintos; perfil de cume duplo ausente |
| **B. Face central** | **WRONG** | Plano liso sem acidentes; corredor do Cóndor não existe como vale; leque de pistas regular (listras paralelas); sem rollovers convexas |
| **C. Ombro oeste** | **ACCEPTABLE** | Platô iniciante existe, mas plano demais; falta banco/degrau entre platô e face |
| **D. Crista Cornisa** | **WRONG** | Lê-se como borda genérica do domo; referência mostra linha de crista definida contornando o sul do summit com portal a leste; sentido do lift segue incerto (§26) |
| **E. Setor leste** | **WRONG** | Comprimido e fundido ao maciço central; referência = bowl próprio (Pioneros) separado por vale/ombro; crista leste inexistente |
| **F. Cono Este** | **ACCEPTABLE** | Topologia ok; forma plana, sem cone/panela; la_copa deságua em plano |
| **G. Base principal** | **WRONG** | Retângulo perfeitamente plano sobrepujado ao morro + skirt em parede vertical (render clay); referência = bacia/banco com grade, drenagem, chegadas de pista |
| **H. Baixo-oeste** | **ACCEPTABLE** | Espinha de Yaretas existe; corredor uniforme, sem meandro; vale largo demais |
| **I. Montanha do meio (Pingüino/Cururo)** | **WRONG** | Banco existe, mas sem sub-crista distinguindo Pingüino de Cururo; corredores over-groomed em canais paralelos visíveis de longe |
| **J. Las Zorras** | **WRONG** | Trincheira uniforme e reta; referência (app3d t≈6 s) mostra espinha longa com meandros suaves descendo ao vale leste |

### Problemas globais

1. **Leitura de heightfield gerado** — simetria, bolhas, planos (§56).
2. **Compressão vertical** — relevo 909 m lê-se mais achatado que a referência;
   setores precisam de correção de forma, não só escala Z (§52).
3. **Compressão leste** — setor leste claramente apertado vs app3d (§51).
4. **Over-grooming** — canais paralelos em toda pista (§21).
5. **Grade 16 m** — larga demais para detalhe de pista/estação (§13).
6. **Skirt** — paredes verticais artificiais nas bordas (visível em render clay).
7. **Tint de dificuldade na neve** — sai do gameplay normal nesta passada (§38).

---

## 3. NOTAS GOPRO — CARÁTER LOCAL (§19)

Fonte: descida Pingüino→Zorros (frames `gopro-*` do manifest).

- **Largura de pista:** leque superior amplo (face inteira groomed, >60 m);
  no corredor médio, fita groomed de ~30–45 m com borda aberta; nunca "corredor
  de trincheira". Largura semântica P9 (12–24 m) subestima o groomed visível.
- **Bordas:** na maioria OPEN (grooming/terreno bastam). Cercas de madeira
  concentram-se em: cruzamentos de lift, linha de crista (t≈329 s), acessos de
  estrada e zona de base. Redes laranja só em torres/estações/fila (t≈28, 409, 429 s).
- **Balizas:** postes esparsos ao longo de bordas ambíguas; sem cerca contínua.
- **Rollers:** comprimento de onda ~10–25 m, altura ~0,5–2 m na pista groomed.
- **Transferências:** trechos planos existem de verdade entre leques; skating ok.
- **Torres de lift:** ~8–12 m; padding laranja na base em áreas operacionais.
- **Base:** fila com cercas de madeira, ticketeria, prédios concentrados;
  chegada de pista deságua em plano com drenagem — não funil.
- **Rocks:** solo exposto aparece junto à borda off-piste perto da base (t≈425 s).

Implicações para autoria: reduzir groom width no terreno (usar largura da curva
para SEMÂNTICA, não para trincheira); dressing: OPEN na maioria, MARKED em
bordas ambíguas, SAFETY em lift/crista/base, CONTROLLED só em fila/iniciante.

---

## 4. PASSO REGISTRADO POR SETOR (executado)

Método: loop MCP Blender (edição bpy no .blend vivo → render workbench clay ×
frame de referência → seat → bake → validate → export → playtest), com
validação verde obrigatória antes de cada save. Terreno final: **251.256 tris /
126.079 verts** (alvo §14 cumprido), relevo 945 m, 0 tris degenerados ou
quase-verticais; densidade local 16 m → 8 m (corredores ±120 m) → 4 m
(corredores ±35 m) via KDTree das curvas (§13).

- **Silhueta/summit (A):** 8 iterações de laplacian mataram as bolhas
  gaussianas; crista ampla E-W com coroa oeste mais alta (~+48 m), platô no
  topo (cap z>1040) e sela dupla-cume; reforço vertical +5,5% no núcleo (§52).
- **Vale de separação leste + crista leste (E, §51):** vale cavado (−42 m)
  ao longo de (1250,−750)→(1420,700) e crista leste erguida (+36 m) — o setor
  de Pioneros agora lê como bowl próprio, não como continuation do maciço.
- **Crista oeste (C/D):** realce (+18 m) ao longo de (−1500,−520)→summit.
- **Face central (B):** 22.222 vértices ganharam costelas convexas (+5,5 m)
  entre centerlines (12–60 m); 2 bandas de rollover (−7 m); leque menos
  regular.
- **De-trench (§21):** 38.551 vértices de borda de corredor suavizados
  (3× laplacian 0.4) — trincheiras com "lips" eliminadas.
- **Bases (G):** grade suave (+1%/m para sul) + ondulação ±2,2 m na bacia
  principal; chegadas de pista sem funil.
- **Bancos (I):** achatamento lateral por perfil (blend 0,70–0,75) nos bancos
  do meio (Pingüino/Cururo) e ombro sul do summit — domes gaussianos mortos;
  5 domes residuais achados por scan de proeminência (>42 m) achatados por
  ring-average.
- **Cura de artefatos:** 92+44+23+10 tris quase-verticais de bordas de flatten
  curados por smooth local; 5.013 vértices de arestas íngremes (>14 m)
  suavizados no healing final.

**Lifts:** re-assentados no terreno esculpido (polilinha fina de 2,5 m
integral na curva; folga ≥ 6 m; endpoints +4,5 m) — `seat_el_colorado.py`.
**Pistas/empties:** re-assentadas (pistas +0,6 m; empties +1,2 m) após cada
passada — tolerâncias do validator mantidas sem relaxar nada.

**Cornisa (§26):** mantida a interpretação P9 (sobe do portal leste para a
crista) — o app3d não resolve o sentido real (LOW confidence); gameplay de
retorno do setor leste preservado; incerteza documentada em §5/§6.

**Dressing (§30–§37):** 10 curvas anotadas (2× SAFETY, 2× QUEUE, 2×
SNOWFENCE, 2× MARKERS, 2× OPENEDGE) → bake determinístico em 32 meshes
`DRESS_*` (redes laranja, cercas de madeira, balizas com bandeira de
dificuldade) embutidas no GLB como visual-only; bordas abertas = ausência de
curva + OPENEDGE semântico.

## 5. CONFIANÇA (§53)

- **HIGH:** silhueta do summit e duplo cume (multi-view app3d); base em bacia
  com prédios (app3d t≈12/36 + GoPro t≈233/241); setores existem conforme
  trail maps.
- **MEDIUM:** corredor do Cóndor como vale central; bowl de Los Pioneros;
  larguras de groom.
- **LOW:** sentido real do lift Cornisa (mantém incerteza do P9 — §26 decide
  com o app3d); drenagens finas; forma exata do vale leste.

## 6. INCERTEZAS EM ABERTO / TAREFAS P10

**Lacunas restantes (as 5 maiores):**

1. **Leitura de "slab" no F5** — a pegada retangular do mundo + skirt vertical
   + material branco uniforme ainda dominam a visão orbital; forma macro
   corrigida, mas o read final depende de P10 (shader de neve, atmosfera,
   Andes distantes — §63 tira isso do P9.5).
2. **Summit ainda liso de perto** — sem quecidos/rocha; materiais e decal de
   rocha são P10; geometria aceitável.
3. **Cornisa** — sentido real do lift permanece LOW confidence (mapa
   estilizado não resolve); revisar com melhor referência.
4. **Larguras visíveis de groom** — hoje acompanham a largura semântica da
   curva; máscaras de grooming por textura (P10) darão variação de largura
   sem tocar tracking.
5. **Dressing blockout** — caixas/planos simples; P10 substitui por arte final
   via mesmas curvas (props `style/spacing/height` já semânticos).

**Performance (§45):** 120 FPS (cap) em summit/face central/base/leste no
Chrome; GLB 20,7 MB (antes 5,8 MB); primeira carga ~13 s em local dev (parse
CPU do GLB no loader de teste); collider = mesmos buffers (ADR-019).

**P10 readiness: SIM** — geometria estável e validada; snow shader, atmosfera,
Andes e assets finais podem ser investidos sem decorar a montanha errada.

---

## 7. P10 — ALPINE VISUAL QUALITY (2026-09-16): O QUE FOI RESOLVIDO

| Lacuna do §6 | Estado no fim do P10 |
|---|---|
| 1. Leitura de "slab" no F5 | **Resolvido em grande parte:** shade smooth + neve com material + névoa casada com o horizonte + anéis ANDES_NEAR/FAR autorados; o F5 lê como bacia andina (captura `final/testG`). A borda reta do mundo ainda existe de ângulos rasos. |
| 2. Summit liso de perto | **Parcial:** rocha procedural com borda ruidosa em face > ~48° (shader); quecidos/relevo de cume continuam sem autor. |
| 3. Cornisa (sentido do lift) | **Aberto** (mantém LOW confidence — sem referência nova). |
| 4. Larguras visíveis de groom | **Resolvido:** pegada de groom autorada por vértice (UV `groom`), largura = semântica +12 m com falloff; faces groomadas (leques/vale/base) unem corredores em áreas amplas. |
| 5. Dressing blockout | **Parcial:** DRESS_*/BLD_* agora renderizam no runtime; torres/estações de lift recompostas (travessa, polias, faixa, madeira). Cercas de madeira do bake ainda leem-se como postes+ cabo de perto — arte final pendente. |

**Causa raiz do problema §3 (pista = off-piste):** flat-shading total do
TERRAIN_GAME (facetas de 4 m em toda parte) + ruído de vértice 0,5-3 m +
costelas cruzando corredores. Tudo corrigido no P10 (ver PROGRESS.md P10);
as "lips de 5-9 m" do diagnóstico original eram artefato de métrica (fit
linear contaminado por paredão fora do groom).

**Pendências honestas (para P11+):**
- Prédios blockout (caixas) — arte final de vila.
- Cercas de madeira com tábuas (hoje: postes + cabo).
- Neve trilha/track decals (linhas de descida) e sprays de skid.
- Variação de neve por setor (vento/wind crust) — hoje global.
- Cornisa: sentido do lift segue incerto.
- Face central continua ~30-40° no trecho superior (fiel ao relevo do app3d,
  mas ímpara para azul 06 — revisar grade de dificuldade por pista).
- Bancos íngremes FORA do groom (ex.: borda do banco do Pingüino) ainda
  mostram mottling diamante em ângulo raso — ruído geométrico residual
  (hf ~0,4 m) que o material amplifica; pede passada geométrica local, não
  mais redução de amplitude de shader.
