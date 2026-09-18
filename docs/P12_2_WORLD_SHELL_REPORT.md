# P12.2 — World shell: relatório r8 (aceitação visual pendente)

## Estado

Branch `p12.2-world-shell`, sem merge nem push. A–D implementadas; validação técnica e performance medidas. **E permanece não aceita: r7=6,0/10, r8=5,5/10, estagnação após pivot da saia norte.** Explore conseguiu enxergar as imagens que o coordenador/agente generalista não recebiam. R8: A passa com ressalva, B/C falham, D passa. Não declarar encerramento por testes verdes; a próxima direção artística exige avaliação do usuário.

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
| `python3 -m unittest discover -s tests -p test_dream_layout.py` | 12 testes passam |
| `python3 tools/blender/dream_layout.py` | 880 amostras regeneradas |
| create → seat → validate → export Blender | Todos os marcadores OK; validator sem warnings |
| `npx vitest run` no GLB final | Passou, 51 arquivos / 305 testes |
| `npm run typecheck` | Passou |
| `npm run lint` | Passou após remover import `MeshTerrain` não utilizado |
| `npm run build` | Passou |

A suíte cobre contratos frozen, 5 circuitos estáticos, terrenos/obstáculos, descidas Rapier de 20 s e regressões El Colorado/mountain swap. **Não comprova uma volta física completa por todas as pistas**, nem aprovação visual. Os testes Python cobrem meandro, groom/carve, grade, pad, cone/saia e drenagem.

## Capturas e avaliação

Evidências locais ignoradas pelo git: `.dream-loop/geo-r7-final/{A_overview,B_piste_vila,C_vila_topo,D_periferia_oeste}.png`, metadados JSON por imagem, e `.dream-loop/capture-geography.py`. Base comparável: `geo-r6-control`. Resolução 1280×577, FOV58, fog forçado 300–20000. B/D foram reconstruídos a partir da especificação textual; não são prova de poses pixel-idênticas aos antigos rounds. Comparar r7-final com r6-control.

**Avaliação recuperada via Explore: r7 = 6,0/10** (composição2, luz2, materiais1,5, detalhes0,5). A falha pelo pedestal norte e vila pouco legível; rim e pistas claras passam. B melhorou, mas bermas contínuas/cinco corredores não ficam evidentes. C falha no critério adicional de cone dominante; D passa por fechamento, com ressalva de colo aberto. A avaliação não deve falhar D apenas por não mudar entre rounds. Crítico identifica o pedestal como saia norte; esse é o foco do r8. Evidência: `.dream-loop/judge-geo-r7-retry.md`. Nenhuma mudança global no SnowMaterial.

## Performance

R8 reduziu o GLB de **18,67 MB para ~10,87 MB**. Saia: 14 faixas adaptativas,27.390 vértices/51.128 triângulos (antes74.866/146.080), smooth evita duplicação de normais na exportação. Três esporões norte e descida cúbica substituem o pedestal; seam sul agora coincide com grid4904. Bound de interpolação por coluna≤5,772m, não da superfície inteira. `TERRAIN_GAME` permanece idêntico:176.364 vértices/350.900 triângulos; A renderiza818.084 triângulos/365 draw calls.

R8 final: **59,20 FPS** nos primeiros240 frames após boot, p50=16,7ms/p95=16,8ms, canvas2400×1336; **399,1ms clique→input**, attach16,8ms. Evidências `.dream-loop/r8-fps.json`, `r8-boot.json`. Amostra curta local, não garantia em outras máquinas nem cold-start de rede.

A janela Chromium visível desbloqueou a medição real: **60,00 FPS**, p50 16,7 ms, p95 16,8 ms em 240 frames, canvas 2400×1336 (viewport1200×668), ~926 mil triângulos/372 draw calls. Não confundir o benchmark manual antigo0,77ms com FPS. Evidência: `.dream-loop/r7-fast-seat-fps.json`.

Boot foi medido do clique SIMPLE até `STG:input`, com assets já prefetched no menu e cache local (não cold-start de rede). Antes: **31.343 ms**; `renderer.attach` sozinho30.963ms. Causa: marcadores/torres/placas usavam `MeshTerrain.groundYAt`, raycast de toda a malha, apesar de o bundle já ter índice espacial. Reutilizar esse `TerrainHeightQuery` no terreno entregue ao renderer reduziu attach para **18,3 ms** e boot até input para **390,6 ms**, sem alterar geometria/física. Evidências: `.dream-loop/r7-boot-stages.json`, `r7-boot-fast-seat.json`. Teste `tests/dreamBundle.test.ts` protege consultas, NaN fora da malha, ausência de full raycast e buffers compartilhados.

## Limitações e fechamento

Lago sem material de água; vila/pinos placeholders; fog das capturas diferente do gameplay; groom visual e centerlines semânticas deslocados; saia visual-only. R8 resolve pedestal técnico, mas o crítico ainda descreve apron liso/semi-plástico e bermas fracas. C segue abaixo do alvo. Capturas finais `.dream-loop/geo-r8/`, veredito `.dream-loop/judge-geo-r8.md`. Como o pivot não elevou a nota global, o loop para por estagnação e aguarda decisão visual do usuário, não por conclusão. FPS/boot e redução do asset estão verificados. Testes finais: **51 arquivos/305 TS +12 Python**, typecheck/lint/build e pipeline Blender passam; logs `.dream-loop/r8-tests.log`. Não houve merge/push.
