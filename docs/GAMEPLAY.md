# Gameplay e controles

## Ciclo da montanha

O jogador começa no cume, escolhe uma linha, cruza a largada e tenta chegar
ao portal associado no menor tempo possível. O resultado aparece sem parar
o mundo. É possível continuar até a estação, embarcar com `F` e voltar ao
topo. O mapa (`M`) mostra posição, pistas, lifts e recordes. Os melhores
tempos ficam no armazenamento local do navegador quando disponível.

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

## Modos e movimento

**Simple** transforma direção e sugestões de borda/peso em uma intenção de
controle assistida. **Pro** dá controle direto de heel/toe edge (`Q`/`E`) e
peso longitudinal (`W`/`S`). Os dois modos usam a mesma física. O modo é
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

Pare na zona de embarque e aperte `F`: o rider desliza até a linha de carga,
senta numa ponta da cadeira e quem estava pronto na fila sobe ao lado. No topo
ele se levanta e desliza pela rampa de saída. Durante a subida, `G` acelera o lift
e `H` pula até o topo. `T` alterna dia, fim de tarde e manhã. `#low` reduz
a qualidade visual; `#golden` e `#morning` escolhem a luz inicial. Opções de
diagnóstico ficam em [desenvolvimento e assets](DEVELOPMENT.md).

## Outros riders

A montanha tem gente: riders descem as cinco pistas, fazem fila nos
teleféricos, sobem nas cadeiras e saem pela rampa no topo. Iniciantes ficam
mais na pista verde, descem devagar em curvas derrapadas e caem de vez em
quando; os avançados carvam rápido e arriscam grabs e 360s. Todos desviam do
jogador com antecedência e nunca colidem: são cenário vivo, sem efeito em
tempo, pontuação ou física. Na vila, quem está parado acompanha o jogador com
a cabeça, acena e comemora manobras bem aterrissadas por perto.
