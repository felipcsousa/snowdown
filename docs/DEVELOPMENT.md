# Desenvolvimento e assets

## Verificar alterações

| Comando                | Verifica                        |
| ---------------------- | ------------------------------- |
| `npm run typecheck`    | Tipos TypeScript                |
| `npm run lint`         | Regras ESLint                   |
| `npm run format:check` | Formatação Prettier             |
| `npm test`             | Testes unitários e de simulação |
| `npm run build`        | Typecheck e bundle de produção  |
| `npm run preview`      | Serve o build gerado            |

`npm run format` aplica o Prettier. Os testes em `tests/pinepeak*.test.ts`
cobrem terreno, descida, lifts, park e mobiliário. Os testes em `src/` cobrem
as regras compartilhadas de entrada, simulação, física e renderização.

O jogo distribuído carrega apenas o PinePeak. As montanhas usadas só em
testes (a graybox e as sintéticas) vivem em `tests/fixtures/` e
`tests/helpers/`; o código de produção em `src/` não as importa.

## Assets do jogo

`src/assets/AssetManifest.ts` declara os modelos carregados pelo app. Os
GLBs distribuídos estão em `public/assets/characters/` e
`public/assets/pinepeak/`; as fontes Blender ficam em `assets/characters/`
e `assets/pinepeak/`. O checkout já traz os GLBs, então Blender não é
necessário para rodar o jogo.

| Asset                                 | Fonte e gerador                                                                                                                                                                   |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rider animado                         | `assets/characters/explorer_rigged.blend` → `tools/blender/animate_rider.py`                                                                                                      |
| Instrutores e guia (equipe)           | `assets/characters/staff/*.glb` (malhas geradas por IA) → `tools/blender/build_staff.py` → `public/assets/characters/staff.glb`                                                   |
| Visuais da multidão                   | `assets/characters/crowd/*.glb` (malhas geradas por IA, arte em `crowd/concept/`) → `tools/blender/build_staff.py -- crowd` → `public/assets/characters/crowd.glb`                |
| Portal de largada, arco e cabine      | arte em `assets/pinepeak/park/concept/`; malhas geradas por IA (fora do repositório, ~40 MB cada) → `tools/blender/build_park_props.py` → `public/assets/pinepeak/park-props.glb` |
| Rider do jogador                      | `assets/characters/rider_hero.glb` (malha gerada por IA, 4 vistas) → `tools/blender/build_staff.py` → `public/assets/characters/rider-hero.glb`                                   |
| Helicóptero do heliski                | `assets/pinepeak/helicopter/helicopter_source.glb` (malha gerada por IA) → `tools/blender/build_helicopter.py` → `public/assets/pinepeak/helicopter.glb`                          |
| Pinheiros da floresta                 | `assets/pinepeak/pines/*.glb` (malhas geradas por IA) → `tools/blender/build_pines.py` → `public/assets/pinepeak/pines.glb`                                                       |
| Rider de fallback (poses e rígido)    | `public/assets/characters/snowboarder-poses.glb` e `snowboarder.glb`; `assets/characters/snowboarder_poses.blend`; sem script                                                     |
| Prancha e bindings                    | `tools/blender/build_snowboard.py` → `assets/characters/snowboard.blend` e `public/assets/characters/snowboard.glb`                                                               |
| Pinheiros, lifts e racks              | `tools/blender/build_pinepeak_library.py` → `assets/pinepeak/pinepeak_library.blend` e `public/assets/pinepeak/pinepeak-library.glb`                                              |
| Placas, pórticos e mobiliário do park | `tools/blender/build_park_library.py` → `assets/pinepeak/park_library.blend` e `public/assets/pinepeak/park-library.glb`                                                          |

Para reconstruir os GLBs, execute na raiz do repositório com Blender
disponível no `PATH`:

```bash
blender -b assets/characters/explorer_rigged.blend -P tools/blender/animate_rider.py
blender -b assets/characters/explorer_rigged.blend -P tools/blender/build_staff.py
blender -b assets/characters/explorer_rigged.blend -P tools/blender/build_staff.py -- crowd
blender -b --factory-startup -P tools/blender/build_park_props.py -- --src <pasta com gate.glb, arch.glb, hut.glb>
blender -b --factory-startup -P tools/blender/build_helicopter.py
blender -b --factory-startup -P tools/blender/build_pines.py
blender -b --factory-startup -P tools/blender/build_buildings.py
blender -b --factory-startup -P tools/blender/build_snowboard.py
blender -b -P tools/blender/build_pinepeak_library.py
blender -b -P tools/blender/build_park_library.py
```

### Prédios da vila

Os oito prédios (chalé, chalé em L, hotel, loja, A-frame, casa de pedra,
lodge e capela) são malhas geradas a partir de arte conceitual
(`assets/pinepeak/buildings/concept/*.png` → `assets/pinepeak/buildings/*.glb`).
`tools/blender/build_buildings.py` alinha cada um aos eixos, vira a fachada
para −Y, escala as paredes para a área configurada em `BUILDINGS` sem
esticar a arte, e exporta `public/assets/pinepeak/buildings.glb`:

- um único atlas de cor 4096² (lodge e hotel com um quarto cada, as casas
  dividem a outra metade) e um atlas 2048² só com as vidraças acesas, usado
  como emissivo ao entardecer; no celular o atlas é reduzido para 2048;
- malhas indexadas e sem normais (o material usa `flatShading`);
- `villageCollisionTemplates.ts`, gerado junto: tamanho de cada modelo
  (`VILLAGE_MODEL_SIZE`, de onde a vila tira as medidas), chaminés que soltam
  fumaça e o colisor — uma caixa reta até 4,5 m (acima da cabeça do rider) e
  anéis que acompanham o telhado dali para cima.

Cada prédio varia ±10% de tamanho, igual nos três eixos. Se `buildings.glb`
não carregar, os prédios antigos da biblioteca entram no lugar, com os
colisores dos novos. As chaminés (`CHIMNEYS`) e a posição da entrada do lodge
(`ENTRANCE_X`) são lidas do relatório do próprio build e precisam ser
revistas se uma malha-fonte for gerada de novo.

Os prédios antigos continuam na biblioteca. Para refiná-los, mantendo os
demais modelos distribuídos:

```bash
blender -b -P tools/blender/refine_village_buildings.py
```

O script salva `assets/pinepeak/village_refined.blend` e atualiza a biblioteca
GLB.

Nos prédios antigos, a colisão de cada casa é um ORÇAMENTO DE CONTATOS autorado junto com a arte
(`CONTACT_TRIANGLE_BUDGET` em `village_buildings.py`): paredes, telhados
inclinados (o hull da neve CRU, sem a escultura), sacadas, degraus, chaminés
e marquises conservam sua forma física; ferragens, soleiras e toldos de
tecido não entram — a parede atrás delas já bloqueia, e um toldo inclinado
em altura de cabeça só desviaria o rider para baixo. O próprio build valida
os contatos contra a arte (raios de aproximação e de pouso por BVH) e falha
se um volume alcançável ficar sem contato.

`tests/pinepeakContacts.test.ts` confere o centro dos dois triângulos de
cada célula do terreno, testa a saída do spawn sem remar, aproximações às
quatro fachadas de todas as casas a 180 km/h e o orçamento de triângulos
dos contatos da vila. `tests/pinepeakRide.test.ts` percorre as cinco pistas
e mede a folga da cápsula e dos vértices da prancha renderizada.
`roofSnow.test.ts` verifica a neve e a entrada da casa principal.
A altura pública do terreno usa a triangulação do render/collider;
a interpolação bilinear é usada apenas durante o desenho do terreno.

O batching do cenário é REGIONAL (`sceneryRegions.ts`): a vila merge por
setor ao redor da praça (o hamlet do lago é uma região própria) e as serras
distantes ficam em tiles 4×4. Um módulo só decide o que desenha e o que
projeta sombra — região fora do frustum (com margem) fica oculta, região
além do volume de sombra do sol (~±340 m) sai do passe de sombras. O HUD
técnico mostra `Village regions` e `Far range tiles`.

O plano da multidão (`StaticCrowdPlan`) é produzido NO BAKE, junto do
colisor de obstáculos e do placement de linguagem que ele contorna; a
montagem visual só instancia `LiftTraffic`/`LiftDepartures` a partir dos
layouts (waypoints puros, clonáveis para a main thread — nada de
rasterização de hazards nem placement duplicado pós-bake).

O rider tenta primeiro o modelo animado, depois as variantes de pose e
rígida; se todas falharem, usa um avatar primitivo. A biblioteca de park é
opcional e tem visual procedural como fallback. Terreno e cenário são
assados em um Web Worker enquanto o menu aparece, com fallback na thread
principal.

## Revisar clipes do rider

Com `npm run dev`, `/tools/preview/clips.html?clip=wave&view=front` mostra um
clipe de `explorer-rigged.glb` em seis quadros (vistas `front`, `side`,
`back`). `?fall=18,25` mostra uma queda inteira como o jogo a toca: velocidade
em m/s e ângulo de borda (positivo = borda da frente). `&who=lia` (ou `teo`,
`bento`, `guide`) toca o clipe num personagem da equipe.

## LOD e carregamento

- **Pinheiros:** dois (pinheiro e abeto carregado de neve; o abeto domina
  conforme a altitude sobe), gerados no estilo do rider e levados a ~980
  triângulos com a cor da textura passada para as faces — o mesmo custo dos
  que substituíram, sem textura. Cada um tem as próprias versões de
  distância, feitas do mesmo modelo: completa até 45 m (20 m no celular),
  leve (380) até 180 m (80 m), torno do perfil da árvore (95) até 650 m
  (380 m) e um impostor comum (9) além disso; a muda da beira da pista (55)
  sai do mesmo perfil. Blocos de 150 m; toda troca é dissolvida
  (`forestDissolve`), inclusive completa ↔ leve, que compartilham os buffers
  de instância e dividem a mesma máscara. Detalhe perto da câmera fica
  residente mesmo fora da tela. `pines.glb` (0,3 MB) baixa em paralelo com a
  biblioteca, ainda no menu; sem ele valem os pinheiros da biblioteca.
- **Personagens:** a multidão usa a malha simplificada além de 26 m; a equipe,
  além de 55 m (32 m no celular). O rider do jogador nunca simplifica.
- **Helicóptero:** some além de 900 m (350 m no celular) e só projeta sombra
  até 160 m.
- **Ordem de carga:** rider da multidão e rider do jogador em paralelo; depois
  a prancha; por último, equipe e helicóptero em paralelo. Cada um tem
  fallback se falhar.
- **Texturas no celular:** `capTextureSize` reduz os mapas de cor na carga
  (jogador, equipe e helicóptero a 1024 px; multidão a 2048 px).

## Rider do jogador

O jogador veste `rider-hero.glb` (~25 mil triângulos): a mesma identidade do
rider antigo, com mais definição, feito pelo mesmo processo da equipe. Foi
gerado a partir de quatro vistas (frente, esquerda, costas, direita, nessa
ordem — com duas, o serviço toma a segunda por lateral e funde dois corpos em
cruz), para que a mochila, que a câmera vê o tempo todo, seja modelada e não
inventada. `explorer-rigged.glb` continua sendo o corpo da multidão e a fonte
de todos os clipes; se o `rider-hero.glb` não carregar, o jogador volta a ele.
A troca de jaqueta reconhece o vermelho da textura: o nível de vermelho de
cada uma (`RIDER_JACKET_RED`, `HERO_JACKET_RED`) é impresso pelo
`build_staff.py`.

## Multidão

Toda a multidão veste um de oito visuais próprios (puffer, gorro, parka,
macacão retrô, gorro de orelhas, moletom, tranças, corta-vento): malhas
geradas do mesmo jeito que a equipe, com ~12 mil triângulos (o custo do rider)
e textura de 1024 px, no esqueleto do rider (`build_staff.py -- crowd`;
`crowd.glb` não tem animação). Cada índice de jaqueta é um visual
(`LOOK_BY_JACKET` em `crowdFigure.ts`): a pessoa é a mesma na pista, na fila e
sentada na cadeira, onde os passageiros são instâncias da pose sentada do
próprio visual. Um NPC que assume o lugar de outro (ao descer da cadeira, ao
entrar na pista) troca de malha no mesmo esqueleto (`Figure.wear`).
`crowd.glb` (9 MB) baixa junto com o rider; se falhar, a multidão inteira
volta a ser o rider em oito jaquetas.
Para rever um visual num clipe: `clips.html?clip=tuck&who=crowd_hoodie`.

## Entrar e sair da cadeira

Dois clipes de uma passada só no GLB do rider (`animate_rider.py`):
`chair_sit` (espera na linha olhando para trás, é pego pelo assento, assenta)
e `chair_stand` (chega à frente no assento, empurra, levanta e desliza). Não
tocam sozinhos: `liftAnim.ts` lê a fase do transporte e diz em que ponto cada
um está; o sentar continua por meio segundo depois que a cadeira parte. A
simulação publica `transport.arrival` (os últimos metros da linha) para o
rider se preparar antes do topo. A prancha balança do pé até pendurar na bota
conforme ele assenta (`dangleBoard`). Os NPCs usam os mesmos clipes
(`crowdRiders.ts`). A câmera gira para o lado do rider enquanto ele senta,
sobe e levanta: reta atrás, o mastro da cadeira fica no meio da tela.
Para rever: `clips.html?clip=chair_sit`.

A cadeira é a de `public/assets/pinepeak/lift-chair.glb`
(`blender -b -P tools/blender/lift_chair.py -- split`): a mesma da biblioteca,
com a frente aberta (o aro vira dois braços laterais) e a barra de segurança
com os apoios de pé como malha própria, `LIFT_CHAIR_BAR`, modelada abaixada.
`pinepeakLifts.ts` gira a barra em torno do eixo dela (`CHAIR_BAR_PIVOT`,
igual a `BAR_PIVOT_*` no script) conforme a posição da cadeira no cabo
(`chairBarOpen`): levantada nas duas estações, abaixada na linha. Sem esse
GLB vale a cadeira da biblioteca, com a barra fixa.

## Portal, arco e cabine

O portal de largada, o arco de chegada e a cabine de cronometragem são
malhas geradas, levadas ao estilo da biblioteca pelos passos dos props de
ambiente (cor por face, sem textura; 200 KB os três). `build_park_props.py`
solda os vértices antes de reduzir (as malhas geradas vêm cortadas em cada
costura de UV e a redução as estilhaça), afasta as torres do portal esticando
só a faixa do banner, e acha o banner pela cor para deitar sobre ele o painel
(`*_FACE`) em que o jogo escreve. Eles entram no lugar do START_GATE e do
FINISH_ARCH da biblioteca do park e das cabines feitas de caixas; os
colisores (`pinepeakLanguageColliders.ts`) são os dos modelos novos mesmo que
`park-props.glb` não carregue. As medidas dos colisores saem do relatório do
build e precisam ser revistas se uma malha for gerada de novo.

## Helicóptero

`build_helicopter.py` põe a malha gerada em escala (9,5 m), nariz para a
frente, esquis no chão e origem sob o mastro, e separa o rotor principal
(`HELI_ROTOR`) do corpo (`HELI_BODY`) para o jogo girá-lo. A malha vem em
ilhas soltas: o rotor é tudo o que está acima do mastro e não é vermelho (a
ponta da deriva da cauda também fica lá em cima). Fica estacionado no
heliponto da vila, com caixa de colisão; o guia espera ao lado.

## Personagens da equipe

Lia, Teo, Bento e o guia de heliski têm modelo próprio (~23 mil triângulos e
textura de 2048 px cada, mais que o dobro do rider): quem o jogador procura
tem mais detalhe que a multidão. Cada um nasce de uma arte gerada a partir do
render do rider em T-pose e convertida em malha (Tripo, via Higgsfield);
`build_staff.py` vira a malha para a frente do rider, ajusta à envergadura
dele, copia os pesos de pele superfície a superfície e prende tudo acima da
gola ao osso da cabeça. Por compartilharem o esqueleto, usam os clipes do
`explorer-rigged.glb` — o `staff.glb` não tem animação. Ele carrega por
último; até lá (ou se falhar) a equipe aparece como rider de jaqueta
vermelha.

## Inspecionar terreno e desempenho

```bash
node tools/pinepeak/run.mjs /tools/pinepeak/inspect.ts pinepeak.png
node tools/pinepeak/run.mjs /tools/pinepeak/flow.ts
node tools/pinepeak/run.mjs /tools/pinepeak/curvature.ts
node tools/pinepeak/run.mjs /tools/pinepeak/edges.ts
node tools/pinepeak/run.mjs /tools/pinepeak/timing.ts
```

`inspect.ts` grava um PNG do terreno (o argumento é o nome do arquivo);
`timing.ts` mede o tempo de bake do terreno, da montanha e do cenário.

No jogo, `F2` mostra a topologia no mundo; `F3` abre telemetria; `F4` ativa
gizmos (teclas `1`–`8` escolhem cada um); `F5` usa a câmera aérea; `F9`
exporta a telemetria da sessão. `F6`, `F7`, `F8` e `F10` alternam camadas de
feedback. `#debug` mostra o HUD de depuração e `#motionAudit` habilita a
auditoria de movimento no carregamento.

O build atual inclui Rapier no chunk principal e o Vite pode avisar sobre
seu tamanho. Para investigar desempenho em uma máquina específica, use o
overlay `F3` e os tempos do DevTools antes de alterar LOD, sombras ou
resolução adaptativa.
