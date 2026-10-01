# Refinamento visual e canhões de neve

## Assets

- Pinheiros próximos: PINE_A 222 → 984 triângulos; PINE_B 204 → 972. Copas com mais camadas, recortes e assimetria. PINE_MID permanece em 72 e PINE_FAR em 10.
- Animais: raposa 700 → 2.729; íbex 900 → 3.509. Suavização limitada e dimensões/origens preservadas; cores existentes mantidas e material de pelagem com textura fina.
- Rochas grandes: malha próxima com 240 triângulos em vez de 80, alternada a 130 m da câmera. Fraturas rasas preservam os vértices de contorno e a base; o collider continua sendo a malha original. Essa pequena diferença de relevo é visual.
- Cabines e trenós: cantos arredondados, madeira, metal, tecido e borracha. Os trenós continuam com geometria compartilhada com a colisão.
- Estações, cadeiras e snowcats: materiais recebem detalhe de superfície e variação de rugosidade sem aumento indiscriminado de polígonos.
- Chalés: atlas existente ampliado para 1024×256, com juntas de tábuas, desgaste e rugosidade variável.
- Superfícies compartilhadas: atlas procedural de 896×128 para madeira, pedra, metal, borracha, tecido, pelagem e folhagem. O relevo altera a iluminação; a paleta original permanece. Neve, vidro e placas legíveis recebem tratamento separado.

As texturas são geradas pelo runtime, sem downloads externos. Os GLBs foram deduplicados e suas cores quantizadas em 8 bits com glTF Transform. Posições e normais continuam em float para preservar os contratos dos carregadores.

## Canhões

18 equipamentos nas laterais das cinco pistas: 9 de torre, 4 de tripé e 5 móveis. O algoritmo tenta quatro posições ao longo de cada pista, com alternativas de lado/posição; rejeita terreno íngreme, corredores de outras pistas, lifts, construções e o lago. Pine Traverse recebeu dois equipamentos, por ter menos posições seguras.

O corpo fica ao menos 5 m além da borda de qualquer pista. Um raio de 6 m mantém árvores, rochas e pequenos props fora da máquina. As máquinas apontam para a pista com componente descendente. O pé assenta no ponto mais baixo da área de apoio, e o collider usa a mesma posição e orientação. Canhões de torre têm base, coluna e cabeça separadas na colisão, evitando uma parede invisível sob a plataforma.

Os canhões estão posicionados e carregados; jatos de neve e som de operação não fazem parte desta rodada.

## Fonte e revisão

- `tools/blender/refine_pinepeak_scenery.py`: atualização preservando os demais nós da biblioteca.
- `assets/pinepeak/refined_library.blend` e `refined_ambient.blend`: fontes editáveis desta rodada.
- `tools/preview/assets.html`: prévia interativa com orbit/zoom e enquadramentos da floresta/equipamentos.
- `tools/pinepeak/snowguns.ts`: relatório reproduzível de posicionamento.

## Validação

Build TypeScript/Vite, lint, suíte Vitest completa; testes de carregamento dos GLBs reais, orçamento dos LODs, dimensões dos canhões, espaços livres, raycasts Rapier e descarte compartilhado de texturas. Prévia WebGL verificou todos os tipos de canhão, pinheiros, cabine, trenós, animais, cadeira e snowcat sem erros de shader.
