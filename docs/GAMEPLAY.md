# Gameplay e controles

## Ciclo da montanha

O jogador começa no cume, escolhe uma linha, cruza a largada e tenta chegar
ao portal associado no menor tempo possível. O resultado aparece sem parar
o mundo. É possível continuar até a estação, embarcar com `F` e voltar ao
topo. O mapa (`M`) mostra posição, pistas, lifts e recordes.

| Pista           | Dificuldade | Chegada            |
| --------------- | ----------- | ------------------ |
| Summit Line     | vermelha    | vila               |
| Pine Traverse   | azul        | base do Pine Lift  |
| Ridge Run       | preta       | base do Ridge Lift |
| Lake Route      | verde       | vila               |
| Village Descent | laranja     | vila               |

Cada pista tem metas de ouro, prata e bronze definidas em
`src/simulation/mountain/pinepeak/pinepeakLayout.ts`. O tempo da corrida vem
dos ticks da simulação. A sessão também registra distância, velocidade,
tempo no ar, curvas, derrapagens e quedas.

## Caderno de férias

Cada pista tem quatro carimbos: medalha, linha limpa (sem quedas e pouco
derrapando), estilo (pontos de manobra numa só descida) e flocos (todos os
da pista, em quantas vezes for). O resultado da descida mostra os carimbos
ganhos e quanto faltou para o próximo; o mapa mostra os de cada pista. Os
carimbos somam um título e liberam jaquetas, escolhidas em Pausa → Caderno
de férias. Recordes, carimbos, flocos e jaqueta ficam salvos no navegador.

"Voltar à largada", no resultado e na pausa, recoloca o rider logo acima do
portal da pista em curso ou da última terminada; a descida em curso é
descartada. Não funciona durante a subida no teleférico. A direção completa
está em [Férias em PinePeak](design/VACATION.md).

## Aulas

Os instrutores — personagens próprios, de uniforme vermelho e branco, rosto
à mostra e um marcador flutuante — esperam
logo acima dos portais: Lia na Lake Route (curvas ligadas, carve limpo,
frenagem) e Teo na Village Descent (pop carregado, grab, pouso firme). Pare
ao lado e aperte `F` (ou o botão de contexto no toque). Cada passo só é
concluído fazendo o movimento; uma tentativa falha recebe uma frase sobre o
erro observado. A aula continua enquanto você desce e sobe de lift;
"Encerrar aula" fica no menu de pausa. Aulas concluídas ficam salvas no
caderno e podem ser repetidas.

Bento, na largada da Ridge Run, dá a aula avançada (carve em velocidade,
curvas rápidas, giro de 360°). Na vila, ao lado do helicóptero estacionado no heliponto (lado leste da praça), o guia de
heliski mostra o que falta para liberar a expedição: essa aula, uma medalha
e uma linha limpa na Ridge Run. A liberação fica salva e vale uma jaqueta; a
área de heliski em si ainda não existe.

## O dia de férias

O dia avança nas subidas de teleférico: a cada subida a luz anda um trecho
da manhã ao fim de tarde, com as nuvens correndo no céu enquanto a cadeira
sobe. São sete subidas da primeira luz ao pôr do sol, mas o jogo não mostra
contagem: a hora é a luz e o céu, e o caderno diz só "Dia 3 · fim de
tarde". Pausar, parar, acelerar o lift ou "Voltar à largada" não gastam
nada. Na penúltima subida o jogo avisa que o sol está baixando; depois da
última o dia fica em fim de tarde e os lifts continuam abertos. Na vila, pare em frente ao alojamento central e aperte
`F`: ele mostra o resumo do dia, três sugestões para o caderno e "Dormir até
amanhã", que começa o dia seguinte. O dia e as cadeiras ficam salvos.

## Clima e evento do dia

Cada dia tem um clima: céu limpo, nublado, nevando ou neve fresca (a manhã
limpa depois de um dia de neve). O nome do dia é fixo, mas o tempo se move
dentro dele: a neblina da manhã se desfaz, as nuvens fecham à tarde, uma
nevasca passa. Entre uma subida e outra o céu avança sozinho, devagar,
enquanto você está na montanha (uma frente entra, a neve engrossa e afina
em ondas); a subida seguinte completa o passo diante dos seus olhos. O
caderno mostra o céu de agora e o alojamento, como o dia de amanhã vai
evoluir. O clima muda a luz, a
visibilidade, a neve no ar e a neve no chão (neve nova cobrindo o corduroy e
as rochas, neve soprada pelo vento, rastro mais fundo em neve solta), nunca
a física. Cada clima traz um evento: recorde numa pista
(céu limpo), sessão de manobras (nublado), linha limpa (nevando) ou tempo
andando fora de pista (neve fresca). O evento abre e fecha em horas do dia
("abre no fim da manhã", "aberto até o meio da tarde"), é opcional e vale um por dia; três eventos vencidos liberam uma
jaqueta. O dia, o clima e o evento aparecem ao começar o dia, em Pausa →
Caderno de férias e no alojamento, que também mostra a previsão de amanhã.

## Modos e movimento

**Simple** transforma direção e sugestões de borda/peso em uma intenção de
controle assistida: a prancha nunca gira mais rápido do que a borda consegue
levar o rider, então mais direção é sempre mais curva, em qualquer
velocidade. O freio devolve a derrapagem (prancha atravessada). **Pro** dá
controle direto de heel/toe edge (`Q`/`E`) e peso longitudinal (`W`/`S`),
sem esse limite: inclinar (`A`/`D`) mais do que a borda aguenta derrapa. Os
dois modos usam a mesma física. O modo é
escolhido antes de iniciar e permanece fixo até reiniciar (`R`).

`A`/`D` dirigem no chão e giram o corpo no ar; `Espaço` carrega o pop e soltar
executa o salto. `Shift` freia. `C` ou `Ctrl` abaixa o corpo no chão e faz
grab no ar. `V` dá uma remada em baixa velocidade; segurar `V` por 0,5 s
solta ou encaixa a prancha para andar a pé. A pé, `WASD` é relativo à câmera.
Regular/Goofy é selecionado no menu e salvo no navegador. O rider também
pode descer em switch.

## Gamepad e teclas alternativas

As setas equivalem a `W`/`A`/`S`/`D`. No gamepad (layout padrão), o analógico
esquerdo dirige (eixo X) e distribui o peso (eixo Y); `A`/Cross faz o pop,
`B`/Circle freia, `X`/Square agacha ou agarra, `Y`/Triangle embarca no
teleférico e `RB`/R1 rema. Em Pro, `LT` e `RT` aplicam pressão no heel e no
toe edge; o Simple ignora os gatilhos.

## Toque (celular e tablet)

Em telas de toque os controles aparecem sozinhos: a metade esquerda é um
stick flutuante (arraste para curvar; para cima/baixo distribui o peso) e à
direita ficam `Saltar` (segure para carregar o pop, solte para saltar),
`Frear`, `Agachar` (grab no ar), `Remar` (segure para soltar a prancha) e
`Lift`. `II` pausa e `Mapa` abre o mapa de pistas. Num notebook com tela de
toque eles surgem no primeiro toque. Sem preferência salva, esses aparelhos
começam na qualidade Desempenho, com um perfil próprio de celular (LODs e
sombras mais curtos); a opção continua em Configurações.

## Truques e park

Giros, flips, grabs e slides em boxes somam pontos. O jogo avalia rotação,
velocidade, zona e impacto do pouso; quedas e pousos instáveis podem quebrar
o combo. O park tem kickers e boxes, incluindo a linha da Village Descent.
Flocos nas pistas são colecionáveis; alguns ficam no ar sobre saltos. O áudio
acompanha borda, superfície, vento, lifts, impactos e truques; vibração e
efeitos visuais reforçam velocidade e aterrissagens.

## Teleféricos e apresentação

A zona de embarque fica ao lado do labirinto da fila, marcada por um
losango flutuante: pare ali e aperte `F`. O rider sobe por fora da grade,
entra no cercado pelo portão lateral, cruza até a linha de carga e senta
numa ponta da cadeira; quem estava pronto na fila sobe ao lado. As grades
externas da fila são sólidas. No topo ele se levanta e sai pelo corredor de
desembarque. No Summit Express, segurar esquerda ou direita ao levantar
escolhe a saída: Pine Traverse à esquerda, Ridge Run à direita, Summit Line
em frente. Durante a subida, `G` acelera o lift
e `H` pula até o topo. `T` alterna dia, fim de tarde e manhã até a próxima
cadeira (a luz segue o dia de férias). `#low` reduz a qualidade visual;
`#golden` e `#morning` fixam a luz e desligam o relógio de luz. Opções de
diagnóstico ficam em [desenvolvimento e assets](DEVELOPMENT.md).

## Quedas

A queda depende de como o rider vinha: devagar, ele senta atrás da prancha
(borda de trás) ou vai aos joelhos (borda da frente); em velocidade média
bate na neve e gira deslizando; acima de uns 55 km/h capota por cima da
prancha, e duas vezes acima de uns 80 km/h. Depois se levanta em 1,2 s e
volta a andar.

## Outros riders

A montanha tem gente: riders descem as cinco pistas, fazem fila nos
teleféricos, sobem nas cadeiras e saem pela rampa no topo. Iniciantes ficam
mais na pista verde, descem devagar em curvas derrapadas e caem de vez em
quando; os avançados carvam rápido e arriscam grabs e 360s. Todos desviam do
jogador com antecedência e nunca colidem: são cenário vivo, sem efeito em
tempo, pontuação ou física. Na vila, quem está parado acompanha o jogador com
a cabeça, acena e comemora manobras bem aterrissadas por perto.
