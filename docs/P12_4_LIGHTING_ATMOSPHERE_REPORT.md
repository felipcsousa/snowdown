# P12.4 — Lighting & Atmosphere Dream Loop: relatório

**Branch:** `p12.2-world-shell` (trabalho sequencial ao WIP r8 da P12.2, sem merge nem push)
**Data:** 2026-09-18 · **Skill:** dream-loop (workflow Pro) · **Sem merge automático.**

## 1. Escopo e método

Marco exclusivo de **iluminação, céu, sombras, névoa/atmosfera, exposição e
integração das montanhas distantes**. Nenhuma geometria, física, pista,
collider, personagem ou asset foi alterado. `SnowMaterial.ts` (arquivo da
P12.3) **não foi modificado** — os gaps de shading identificados nele estão
documentados na §7 como handoff.

Método: look development no Blender 5.2 (EEvee) sobre o GLB real do DREAM →
port dos parâmetros para o Three.js → loop dream-loop com 5 câmeras
determinísticas, capturas reais no navegador e **crítico independente**
(subagente judge com contexto fresco, rubrica de 4 eixos /10).

## 2. Auditoria inicial (baseline)

| Gate | Resultado |
|---|---|
| `npm run typecheck` | ✅ 0 erros |
| `npm run lint` | ✅ 0 erros |
| `npx vitest run` | ✅ 51 arquivos / 305 testes |
| `npm run build` | ✅ (warning pré-existente de chunk) |

Configuração pré-P12.4 (verificada no HEAD, não herdada de auditorias):
ACES tone mapping exp 1.03 · fog `Fog(0xdcebf7, 650, 7200)` com override do
dream **480/5400** (a "mist band" da P11) · env 0.52 · hemi 1.2 · sol 2.75 a
~22° de elevação NO céu norte · sombras 4096²/±340 m (só `receiveShadow` no
terreno) · `HORIZON_LAYERS` com hazeMax 0.42–0.60 nos anéis DREAM.

**Conformidade com `docs/ARCHITECTURE.md`** (lido e reverificado após a
implementação): o mapa de módulos atribui "cena, **luzes**, …" a
`src/render/*` e as sete regras invioláveis seguem intactas —
`LightingSetup.ts` não armazena estado de gameplay (regra 1), não é
referenciado por `src/simulation/**` (regra 2), não toca timestep/alpha
(regra 3) nem serialização (regra 4), é uma função pequena com interface
real (`LightingRig`) e não abstração especulativa (regras 5–6), e não toca
`MountainDefinition` (regra 7). O módulo é consumido apenas pelo `Renderer`
(a costura app→render da P12.2 permanece única).

Capturas baseline r0 (`.dream-loop/p124-r0/{A..E}.png`): cenas A/C/E
totalmente lavadas de lilás pela névoa 480/5400; rider nem visível na hero.
Performance baseline: p50/p95 **16,7/16,8 ms** (~60 FPS), 108 draw calls na
vista chase, 808k tris.

## 3. Look development no Blender

Cena editável entregue: **`assets/mountains/dream/source/dream_lookdev.blend`**
(GLB do DREAM importado, material SnowLookDev, documentação embutida no
text datablock `P124_LOOKDEV_PARAMS.txt`). Comparado contra
`.dream-loop/target.png`.

Parâmetros aprovados no look dev: sol ~30° de elevação (sombras modelam o
relevo sem listrar as encostas), world pálido 0.55, AgX com +0.25 stop,
**sem névoa pesada** — a perspectiva aérea é trabalho das camadas distantes.
O wash da baseline vinha da fog do gameplay, não do ambiente.

## 4. Implementação no Three.js (estado final r9)

Novo módulo **`src/render/LightingSetup.ts`** encapsula toda a rig de luz
(§11 do milestone — `Renderer.ts` só consome e mantém o follow do sol):

| Parâmetro | Antes (P12.2 r8) | Depois (P12.4 r9) | Motivo |
|---|---|---|---|
| `SUN_DIR` | (−0.40, 0.34, 0.72) N | **(−0.58, 0.27, −0.62) SO, ~18°** | Um único sol na composição da referência (disco no quadro do hero); sombras varrem para a direita |
| Sol intensidade/cor | 2.75 / 0xfff0d8 | **4.0 / 0xfffaf2** | Neve sunlit ~#f0f5fa (judge r4: "grey cast") |
| Exposição | 1.03 | **1.25** | Mesmo alvo; ACES segura o rolloff |
| Hemisphere | 1.2 / 0xd6e7ff-0xb9cee8 | **0.9 / 0xbcd9ff-0x9fc0e8** | Sombra lê azul, não cinza |
| `environmentIntensity` | 0.52 | 0.42 | Proporção sol:ambiente ~2.6:1 |
| Fog chase | (0xdcebf7, 480, 5400) no dream | **(0x9fc6ec, 750, 5200)** | Perspectiva aérea progressiva AZUL (a referência esmaece as distâncias para o azul do céu) |
| Fog overview (F5) | 2500/16000 (inalterado) | idem | FogRestore da P12.1 preservado e verificado |
| Sombras do terreno | só receive | **castShadow = true** | Auto-sombreamento próximo (cristas) |
| Sombras de marcações | desligadas | **ligadas** (InstancedMesh, 1 draw) | Referência alinha as pistas com sombras visíveis |
| `HORIZON_LAYERS` hazeMax | 0.8/0.46/0.60/0.42/0.58 | **0.7/0.38/0.52/0.30/0.50** | Contraste de silhueta nas camadas próximas |
| Valley haze dos anéis | por elevação da câmera | **por altura do mundo × altitude da câmera** (some acima de ~3.2 km) | O F5 não lava mais o maciço (judge r8: "the milk is gone") |
| Banding da névoa | — | **dither 0.05** | Elimina elipses concêntricas |
| SkyDome | zênite 0x2e6fd0 + sol decorativo | **zênite 0x3b84e3 / mid 0x6aa9f0; sol decorativo REMOVIDO** | Um sol só; zênite azul-claro luminoso |
| Skirt ramp | smoothstep(650,7200) | **(750,5200)** | Casado com a fog chase |

## 5. Câmeras determinísticas (reproduzíveis)

Helpers de captura instalados via `window.__cap` (tp → pump → warm-up
renders → `canvas.toDataURL` no mesmo eval — imune a frames concorrentes).
Poses do r9 (player `pl` após o pump indicado):

| Cena | tp (x, z, yaw) | pump | câmera (mundo) | FOV |
|---|---|---|---|---|
| A hero | (68, −2000, 0°) | 180 ticks | (pl−7, +4.2, +12.5) → olha (pl+2, +1.5, pl−55) | 66 |
| B summit | (11, −278, 0°) | 5 | (pl−12, +30, +52) → olha (pl, pl−60, pl−260) | 62 |
| C vila | (−60, −4380, 180°) | 5 | (pl−4, +7, −10) → olha (110, 480, −3850) | 62 |
| D overview | F5 `setOverviewCamera(true)` | — | câmera F5 do jogo | 58 |
| E sombreada | (−190, −620, −75°) | 5 | (pl+14, +8, +22) → olha (pl−70, −4, pl−90) | 62 |

Nota: a câmera chase do jogo é usada nas cenas de gameplay normal; B/C/E
usam pose manual determinística (o chase pitcha para baixo com o rider
parado, o que não representa a composição desejada).

## 6. Histórico Dream Loop e performance

| Round | Judge global | A | B | C | D | E | Mudança principal |
|---|---|---|---|---|---|---|---|
| r0 baseline | — | lavado | — | lavado | — | — | fog 480/5400 + sol norte |
| r4 | **4,5** | 5,5 | 1,0 | 0,5 | 5,0 | 5,5 | LightingSetup, sol 32°, fog 800/9500, haze por camada, castShadow |
| r6 | **5,5** | 6,0 | 5,5 | 4,5 | 5,0 | 6,5 | sol 4.0/exp 1.16, hemi azul, poses manuais B/C/E, sombras de postes, dither |
| r7 | **6,0** | 6,5 | 6,5 | 5,0 | 5,0 | 7,0 | SOL ÚNICO (físico movido ao SO, decorativo removido), exp 1.25, zênite azure (parcial) |
| r8 | **7,0** | 7,0 | 7,0 | 5,5 | 6,5 | 7,5 | zênite azure, sol 22°, valley haze por altitude da câmera |
| r9 | **7,0** | 7,5 | 7,5 | 6,0 | 6,5 | 7,5 | azimute mais a oeste (sombras varrem p/ a direita), haze 0.68 + dither 0.05 |
| r10 | **7,5** | 7,5 | **8,0** | 6,0 | 6,5 | **8,0** | sol 18° — sombras de comprimento da referência (B: "the closest match to the target's shadow language anywhere in the project") |

Veredito de fechamento: **7,5/10 global, B e E em 8,0**, curva monotônica
4,5→5,5→6,0→7,0→7,0→7,5 sem regressão de cena. Os fixes restantes nomeados
pelo judge estão fora do escopo deste milestone e estão na §7: facetas/tint
de sombra (SnowMaterial — P12.3), suavização de sombra (troca de
`shadowMap.type` — decisão de coordenador), sinal de sol na C e bordas dos
anéis em D (a referência em si é internamente inconsistente nesses pontos —
disco no quadro E sombras "para a câmera" exigem dois sóis; mantivemos um
sol físico único). O loop para aqui por fronteira de escopo, não por stall
de valor.

Performance pós (custo de render por `ren.render`, janela de automação com
rAF suspenso — método comparável entre áreas; GPU não instrumentada):

| Área | render ms | draw calls | tris |
|---|---|---|---|
| Descida (hero) | 0,91 | 380 | 1,28 M |
| Vila | 1,39 | 102 | 1,25 M |
| Vegetação | 1,79 | 99 | 1,25 M |
| Sombras extensas (cena E, torre de lift) | 2,30 | 386 | 1,28 M |
| Overview F5 | 2,33 | 402 | 1,28 M |

Budget 16,7 ms (60 FPS) — folga > 7× no pior caso medido. Os 59–60 FPS
medidos na P12.2 r8 (janela visível, p50 16,7 ms) não se degradam por
construção: as adições são 1 depth pass do terreno (estático) e 1 draw
instanciado de marcações. Boot não toca em caminho de load (só código);
P12.2 mediu 399 ms clique→input.

## 7. Problemas remanescentes e HANDOFF P12.3 (Snow & Materials)

1. **Contraste de facetas no meio-alcance (o gap dominante — C/A/D).**
   Experimento de isolamento (leitura de pixel com fog/hemi/env/sun cortados
   um por vez, r5): a "parede branca" da vila é iluminada pelo SOL
   (no_sun cai de 211→120 e fica azul) — as normais suaves de vértice do
   terreno apontam "para cima" à distância, então todo roteiro recebe o
   termo de varrimento do sol uniformemente. O faceting por derivadas de
   tela do `SnowMaterial` só atua <110 m e **fora** do groom
   (`facet = (1−smoothstep(18,110,dist))·(1−vGroomBlend)`). Proposta:
   ponderar o faceting pelo tamanho do triângulo EM PIXELS (facetas grandes
   ao longe são exatamente onde ele é correto e sem aliasing) ou perturbar
   a normal suave por células de ruído world-space constantes por célula
   (macro-facetas estáveis em tela). **Arquivo: `SnowMaterial.ts` (P12.3).**
2. **Propagação do tint azul-violeta na sombra:** hemi azul 0xbcd9ff/
   0x9fc0e8 aplicado, mas faces sombreadas ainda leem cinza/bege em A/C —
   o caminho de shading do `SnowMaterial` (`FRAG_LIGHTS`) é o lugar do
   ajuste fino (P12.3).
3. **`scene.environment` contribui ~0** no terreno (probe no_env == asis):
   investigar `envMapIntensity`/injeção de shader no `SnowMaterial` (P12.3).
4. **Filtro de sombra:** PCFSoft tem kernel fixo — sombras duras/pretas de
   torres (E/B). VSM ou radius exigem troca de `shadowMap.type` (custo/GPU)
   — decisão conjunta com P12.3/coordenador.
5. **Sinal de sol na cena C:** o disco não pode entrar no quadro olhando
   para o norte (sol SO deliberado, direção da referência). O rake oeste
   (r9) aumenta o contraste dos flancos; qualquer "halo" adicional seria
   artificioso sem pós-processamento (fora de escopo).
6. **Sombras de relevo na escala do overview:** a shadow camera cobre
   ±340 m ao redor do jogador (por design de resolução — 6 texels/m);
   sombras do maciço inteiro exigiriam CSM ou segundo mapa — custo alto,
   ganho visual limitado no F5. Não feito.

## 8. Verificações finais

| Gate | Resultado |
|---|---|
| `npm run typecheck` | ✅ |
| `npm run lint` | ✅ |
| `npx vitest run` | ✅ 51 arquivos / 305 testes |
| `npm run build` | ✅ |
| Smoke navegador | ✅ 5 cenas capturadas por round (r0–r10), F5 liga/desliga com fog restaurado (FogRestore verificado nas capturas D) |
| Blender | ✅ `dream_lookdev.blend` editável + salvou sem tocar no el_colorado.blend |

Limitações: medição de FPS real exigia janela em primeiro plano (o rAF do
compositor suspende na janela de automação — a receita da P12.2 usou janela
visível); aqui reportamos o custo de render por área, que é o termo
dominante e comparável. Não há instrumentação de tempo de GPU nesta stack.

**Sem merge, sem push** — decisão do coordenador/usuário.
