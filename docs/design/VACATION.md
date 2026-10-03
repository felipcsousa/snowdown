# Férias em PinePeak — direção de jogabilidade

Você está de férias na montanha. O ciclo imediato é escolher um objetivo,
subir, tentar uma linha, ver o que faltou e tentar de novo. O ciclo longo é o
dia: voltar ao alojamento, ver o que conquistou e a previsão de amanhã.

Status por etapa no fim do documento. O que não está marcado como feito é
direção de design, não comportamento do jogo.

## Princípios

- O rider evolui em repertório, autonomia e reconhecimento, nunca em
  potência. Não há melhoria numérica de prancha ou atributo: os recordes
  medem habilidade.
- Toda recompensa prova um feito. Não há loja nem moeda.
- Lições certificam o que o jogador faz; nunca bloqueiam um movimento que
  ele já tem. Assistir a um texto não conclui nada.
- Provas cronometradas rodam sempre em condição padrão. Clima muda o que
  vale a pena fazer no dia, não a física das provas.
- O relógio nunca encerra uma prova nem teleporta o jogador.

## Caderno de férias

Cada pista tem quatro carimbos, e a cor de cada um é a sua trilha:

| Carimbo     | Trilha     | Como se ganha                                        |
| ----------- | ---------- | ---------------------------------------------------- |
| Medalha     | controle   | Terminar a pista com qualquer medalha                |
| Linha limpa | controle   | Sem quedas e até 25% do tempo derrapando             |
| Estilo      | estilo     | Pontos de manobra numa só descida (alvo por pista)   |
| Flocos      | exploração | Pegar todos os flocos da pista, em quantas vezes for |

O resultado de cada descida mostra os carimbos ganhos e a distância até o
próximo. Os carimbos somam um título (Turista, Aprendiz, Rider, Local, Guia
da montanha) e liberam jaquetas; cada jaqueta nomeia o feito que a liberou.

Repetição: "Voltar à largada" recoloca o rider logo acima do portal da pista
em curso (ou da última terminada). A descida em curso é descartada. Quando o
relógio existir, voltar à largada de uma prova custaria uma cadeira do dia
(abandonado na etapa 3: só a subida de lift move o dia);
repetir desafio ou lição não custa nada.

## Relógio por atividade

O dia avança por subidas de teleférico (6 a 8 por dia, a calibrar), não por
minutos. Pausar, parar para olhar a vista ou acelerar o lift não custam
nada. A luz acompanha as cadeiras, de manhã ao fim de tarde. O dia termina
com a "última cadeira": o jogo avisa, o jogador sobe mais uma vez e desce
até a vila; o alojamento fecha o dia. As férias continuam depois da primeira
semana e nenhum dia apaga conquistas.

## Plano do dia e previsão

De manhã, o alojamento sugere três objetivos (um por trilha) e o evento do
dia. Nada é obrigatório. À noite, um resumo: carimbos, melhor momento e a
previsão de amanhã.

Cada clima tem uma atividade-título: céu limpo é dia de recorde; depois da
neve é dia de powder, com trilhas de flocos temporárias fora de pista;
nublado ou com vento é dia de park e de lições. O sinal do clima precisa
existir também na qualidade Desempenho, que é o padrão no celular.

## Instrutores

Lições são "siga-me": o instrutor desce na frente e o jogador imita a linha.
Cada trecho mede uma coisa só e devolve uma frase ligada ao erro observado.
Um instrutor ensina carving e frenagem na Lake Route; outro, pop, grabs e
pousos no park. A lição avançada é a ponte do modo Simple para o Pro e conta
para o heliski. Falar de novo repete a lição.

## Eventos

Um diretor escolhe no máximo um evento principal por dia, com seed salva
para que recarregar não sorteie de novo. Eventos perdidos voltam. Primeiros
tipos, sem geometria nova: sessão de park (meta de pontos numa janela),
linha limpa numa pista, seguir um rider e trilha de flocos temporária.

## Heliski

O guia aparece na vila desde o primeiro dia com a lista de requisitos:
aula avançada, medalha na Ridge Run e uma linha limpa na Ridge Run. É o
objetivo longo das férias. A expedição é uma descida guiada, sem repetição,
avaliada pela linha, em janelas de bom tempo com previsão visível.

## Fora deste documento

Cosméticos online, conta e validação por servidor são um projeto à parte.
Pranchas como escolha de estilo (park, carve, powder) ficam para depois do
heliski, sempre com prancha padrão nas provas.

## Etapas

1. **Feito.** Perfil salvo, caderno de carimbos, títulos, jaquetas e volta à
   largada.
2. **Feito em parte.** Dois instrutores (fundamentos na Lake Route, park na
   Village Descent) com passos medidos pela simulação e uma frase por erro
   observado. Falta a demonstração "siga-me": hoje o instrutor fica parado e
   a instrução é texto.
3. **Feito em parte.** O dia avança por subidas de lift (sete da primeira
   luz ao pôr do sol), sem contador na tela: a subida é um time-lapse (luz,
   clima e nuvens atravessam a hora) e o caderno diz só "Dia 3 · fim de
   tarde". Voltar à largada não custa nada. Alojamento na vila com resumo do
   dia, sugestões e "dormir até amanhã". Os lifts não fecham depois da
   última subida: o dia fica em fim de tarde até o jogador dormir.
4. **Feito em parte.** Clima por dia (céu limpo, nublado, nevando, neve
   fresca) definido pela seed do perfil, com um arco próprio dentro do dia
   (`WeatherDay.ts`: nuvens, nevasca, vento, neblina, neve acumulada) que
   avança nas subidas e, entre elas, sozinho (`skyDrift.ts`: o céu anda até
   85% do caminho para a próxima subida em 4 min de montanha). Muda a luz, a névoa e a neve no chão em todas as
   qualidades; a neve no ar existe nas duas, com menos flocos em Desempenho.
   Previsão no alojamento, com a evolução do dia. Um evento por dia
   ligado ao clima (recorde, manobras, linha limpa, fora de pista), com
   janela em horas do dia. Faltam: seguir um rider, trilha de flocos temporária
   e marcação do evento no mapa.
5. **Feito em parte.** Aula avançada com Bento na Ridge Run, guia na vila com
   a lista de requisitos e liberação salva no perfil (vale uma jaqueta).
   **Falta a área de heliski e a expedição**: exigem decidir onde ela fica
   (maciço novo ou faces não usadas da PinePeak) e autorar terreno.
6. Conta e cosméticos online (projeto separado).
