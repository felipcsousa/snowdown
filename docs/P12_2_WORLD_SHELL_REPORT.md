# P12.2 — World shell: relatório r7 (aceitação pendente)

## Estado

Branch `p12.2-world-shell`, sem merge nem push. A–D implementadas; E e a medição de performance de F **não aceitas ainda**. R6 tinha nota 5,5/10 (C/D pass). Não há nota visual válida de r7: tanto a leitura direta quanto o avaliador independente receberam respostas sem conteúdo visual ao abrir os PNGs. Não interpretar ausência de imagem na ferramenta como imagem vazia nem como aprovação.

## Entrega e decisões

- O DREAM usa `dream.blend` → GLB/JSON → `MountainLoader` → `MeshTerrain`. A superfície visual e o collider compartilham buffers; horizonte e saia não colidem.
- O pivot r4 esculpiu o maciço por planforma dentro de um vale, substituindo a leitura de laje retangular.
- R7 separa `dream_groom_authored` do groom/bootstrap congelado. Cinco corredores têm amplitude 36 m e período 440 m (~2,27 S/km). Esse período prioriza a quantidade de curvas solicitada sobre a indicação ambígua de λ150–300 m. Pistes/âncoras semânticas permanecem nos traçados anteriores; piso protegido abrange ambos. Portanto, o centro visual pode divergir até 36 m da centerline semântica — limitação a avaliar no gameplay/minimapa.
- Cone recebe perturbação radial até ±7%. A saia vertical vira flanco inclinado com 40 faixas; cristas leste/sul caem de 235/160 para 165/85 m. Rim tem lobos de 300 m, ±22%, cap de 12 m. Terraço central 250×180 m tem recorte de até 0,5 m.
- A primeira exportação r7 passou ride, mas quebrou o retorno do Mirador. Um apron de corte suave até o embarque Pinguino restaurou a drenagem, sem afrouxar testes nem mover anchors. O asset final foi reconstruído, assentado, validado e exportado novamente.
- O embarque Pinguino já havia sido movido para z=-4380 (piso da bacia); exit Pinguino fica em (-430,-410), acima das cabeceiras oeste. Não reverter para o embarque antigo elevado.
- IDs exportados normalizados: `piste-dream-{main,village,pinguino,zorros,mirador}`, `lift-dream-chair{,-2,-3}`, `run-start-*`, `run-finish-*`, `lift-board-*`, `lift-exit-*`, `spawn-summit-plaza`. Consumidores devem usar a definição carregada, não os IDs procedurais antigos.

## Validação técnica executada

| Gate | Resultado |
|---|---|
| `python3 -m unittest discover -s tests -p test_dream_layout.py` | 10 testes passam |
| `python3 tools/blender/dream_layout.py` | 880 amostras regeneradas |
| create → seat → validate → export Blender | Todos os marcadores OK; validator sem warnings |
| `npx vitest run` no GLB final | Passou, 50 arquivos / 304 testes |
| `npm run typecheck` | Passou |
| `npm run lint` | Passou após remover import `MeshTerrain` não utilizado |
| `npm run build` | Passou |

A suíte cobre contratos frozen, 5 circuitos estáticos, terrenos/obstáculos, descidas Rapier de 20 s e regressões El Colorado/mountain swap. **Não comprova uma volta física completa por todas as pistas**, nem aprovação visual. Os testes Python cobrem meandro, groom/carve, grade, pad, cone/saia e drenagem.

## Capturas e avaliação

Evidências locais ignoradas pelo git: `.dream-loop/geo-r7-final/{A_overview,B_piste_vila,C_vila_topo,D_periferia_oeste}.png`, metadados JSON por imagem, e `.dream-loop/capture-geography.py`. Base comparável: `geo-r6-control`. Resolução 1280×577, FOV58, fog forçado 300–20000. B/D foram reconstruídos a partir da especificação textual; não são prova de poses pixel-idênticas aos antigos rounds. Comparar r7-final com r6-control.

A–D: **BLOQUEADO / não avaliado**. Pendem confirmação de ausência de pedestal reto, bermas contínuas e pistas legíveis, cone ≥30 px acima do maciço leste, rim sem mesa >120 m e leitura do terraço. Não houve alteração global do SnowMaterial para evitar regressão não verificada no El Colorado; contraste 1–2 tons continua sem comprovação.

## Performance

O GLB cresceu para aproximadamente **18,67 MB** (era ~9,8 MB), principalmente pela saia segmentada. `TERRAIN_GAME`: 176.364 vértices / 350.900 triângulos; captura A: ~913 mil triângulos renderizados, 365 draw calls. Esse aumento não está aceito como custo final.

No r7 anterior ao ajuste de drenagem, 120 amostras após warm-up de simulação+render+`gl.finish()` mediram média 0,77 ms, p95 1,10 ms. Isso é somente benchmark manual desta sessão, **não FPS real nem garantia de GPU/produção**. Medição rAF de 8 s retornou zero callbacks, apesar de `visibilityState=visible`; FPS real está bloqueado. Recurso terrain.glb levou 11,5 ms no servidor local/cache — **não é tempo de boot**. Boot completo ainda precisa ser medido. Evidências: `.dream-loop/r7-perf.json`, `r7-raf.json`.

## Limitações e fechamento

Lago sem material de água; vila/pinos placeholders; fog das capturas diferente do gameplay; groom visual e centerlines semânticas deslocados; saia visual-only; crescimento do asset. Preservar o WIP sem merge. Para aceitação final faltam avaliação visual funcional (e iteração conforme veredito), FPS real e boot, revisão do custo da saia e confirmação humana/visual do resultado suficientemente próximo. Não declarar milestone concluído com base apenas nos testes verdes.
