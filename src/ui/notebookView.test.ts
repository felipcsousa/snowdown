import { describe, expect, it } from 'vitest';
import {
  buildLodgeView,
  buildNotebookView,
  buildTodayView,
  buildTrailMapLegend,
  type TodayView,
} from './notebookView';
import { Notebook } from '../simulation/game/Notebook';
import type { StampStatus } from '../simulation/game/Notebook';
import type { PisteInfo, TokenInfo } from '../simulation/game/GameSession';
import { memoryProfileStore } from '../simulation/game/Profile';

const PISTES: PisteInfo[] = [
  { id: 'lake-route', name: 'Lake Route', startRegionId: 'start-lake', medals: [60, 70, 90] },
  {
    id: 'village-descent',
    name: 'Village Descent',
    startRegionId: 'start-village',
    medals: [50, 60, 80],
    styleTarget: 3000,
  },
];
const at = { x: 0, y: 0, z: 0 };
const TOKENS: TokenInfo[] = [
  { id: 1, position: at, air: false, pisteId: 'lake-route' },
  { id: 2, position: at, air: true, pisteId: 'lake-route' },
  { id: 3, position: at, air: false, pisteId: 'village-descent' },
];

const TODAY: TodayView = {
  clock: 'Dia 1 · manhã',
  weather: 'céu limpo · dia de recorde',
  event: null,
  eventsWon: 0,
};

describe('buildTodayView', () => {
  it('tells the clock, the weather and the open event', () => {
    expect(
      buildTodayView({
        clockLabel: 'Dia 1 · manhã',
        weather: 'clear',
        event: {
          kind: 'record',
          pisteId: 'lake-route',
          title: 'Dia de recorde · Lake Route',
          goal: 'Bata seu melhor tempo na pista (ou ganhe uma medalha, se ainda não tem tempo).',
          target: 0,
          fromChair: 2,
          untilChair: 5,
        },
        eventWon: false,
        powderSec: 0,
        chairs: 3,
        eventsWon: 0,
      }),
    ).toEqual({
      clock: 'Dia 1 · manhã',
      weather: 'céu limpo · dia de recorde',
      event: {
        title: 'Dia de recorde · Lake Route',
        goal: 'Bata seu melhor tempo na pista (ou ganhe uma medalha, se ainda não tem tempo).',
        status: 'aberto até o meio da tarde',
        progress: '',
      },
      eventsWon: 0,
    });
  });

  it('a powder event shows its seconds; a won event just says so', () => {
    const powder = {
      clockLabel: 'Dia 5 · dia',
      weather: 'powder' as const,
      event: {
        kind: 'powder' as const,
        pisteId: null,
        title: 'Neve fresca fora de pista',
        goal: 'Ande 45 s fora das pistas, em velocidade.',
        target: 45,
        fromChair: 2,
        untilChair: 5,
      },
      eventWon: false,
      powderSec: 30.7,
      chairs: 3,
      eventsWon: 0,
    };
    expect(buildTodayView(powder).event?.progress).toBe('30/45 s');
    expect(buildTodayView({ ...powder, eventWon: true }).event).toEqual({
      title: 'Neve fresca fora de pista',
      goal: 'Ande 45 s fora das pistas, em velocidade.',
      status: 'vencido',
      progress: '',
    });
  });

  it('a day without an event holds only the clock and the weather', () => {
    expect(
      buildTodayView({
        clockLabel: 'Dia 2 · manhã',
        weather: 'snow',
        event: null,
        eventWon: false,
        powderSec: 0,
        chairs: 0,
        eventsWon: 1,
      }),
    ).toEqual({
      clock: 'Dia 2 · manhã',
      weather: 'nevando · dia de linhas limpas',
      event: null,
      eventsWon: 1,
    });
  });

  it("adds the sky of the moment when it is not the day's own", () => {
    const base = {
      clockLabel: 'Dia 2 · dia',
      weather: 'clear' as const,
      event: null,
      eventWon: false,
      powderSec: 0,
      chairs: 3,
      eventsWon: 0,
    };
    expect(buildTodayView({ ...base, skyNow: 'céu limpo' }).weather).toBe(
      'céu limpo · dia de recorde',
    );
    expect(buildTodayView({ ...base, skyNow: 'sol entre nuvens' }).weather).toBe(
      'céu limpo · dia de recorde · agora: sol entre nuvens',
    );
  });
});

describe('buildNotebookView', () => {
  it('shapes the notebook page: stamps, lessons, jackets', () => {
    const notebook = new Notebook(PISTES, TOKENS, memoryProfileStore());
    notebook.onRun({ pisteId: 'lake-route', timeSec: 85, falls: 0, skidSec: 10, trickScore: 1200 });
    expect(
      buildNotebookView({
        notebook,
        pistes: [
          { id: 'lake-route', name: 'Lake Route', badge: 'green' },
          { id: 'village-descent', name: 'Village Descent', badge: 'orange' },
        ],
        lessonIds: ['fundamentos', 'avancado'],
        today: TODAY,
      }),
    ).toEqual({
      title: 'Aprendiz',
      nextTitle: 'Rider em 5',
      stampCount: 3,
      stampTotal: 8,
      pistes: [
        {
          name: 'Lake Route',
          badge: 'green',
          stamps: [
            stamp('lake-route', 'medal', 'control', 'Medalha', true, 'Conquistado'),
            stamp('lake-route', 'clean', 'control', 'Linha limpa', true, 'Conquistado'),
            stamp('lake-route', 'style', 'style', 'Estilo', true, 'Conquistado'),
            stamp('lake-route', 'flakes', 'explore', 'Flocos', false, 'Faltam 2 flocos'),
          ],
        },
        {
          name: 'Village Descent',
          badge: 'orange',
          stamps: [
            stamp('village-descent', 'medal', 'control', 'Medalha', false, 'Chegue em até 1:20.0'),
            stamp(
              'village-descent',
              'clean',
              'control',
              'Linha limpa',
              false,
              'Sem quedas e até 25% derrapando',
            ),
            stamp(
              'village-descent',
              'style',
              'style',
              'Estilo',
              false,
              '3.000 pts em manobras numa descida',
            ),
            stamp('village-descent', 'flakes', 'explore', 'Flocos', false, 'Falta 1 floco'),
          ],
        },
      ],
      today: TODAY,
      lessons: [
        { name: 'Fundamentos', detail: 'Lia · largada da Lake Route', done: false },
        { name: 'Linha de expedição', detail: 'Bento · largada da Ridge Run', done: false },
      ],
      jackets: [
        {
          id: 'laranja',
          name: 'Laranja PinePeak',
          how: 'Sua de saída',
          css: '#f26b25',
          unlocked: true,
          equipped: true,
        },
        {
          id: 'limao',
          name: 'Verde-limão',
          how: 'Ganhe 3 carimbos',
          css: '#a6e22e',
          unlocked: true,
          equipped: false,
        },
        {
          id: 'lago',
          name: 'Turquesa do Lago',
          how: 'Linha limpa na Lake Route',
          css: '#19d3c5',
          unlocked: true,
          equipped: false,
        },
        {
          id: 'park',
          name: 'Magenta do Park',
          how: 'Estilo na Village Descent',
          css: '#e0218a',
          unlocked: false,
          equipped: false,
        },
        {
          id: 'ridge',
          name: 'Carmim da Ridge',
          how: 'Medalha na Ridge Run',
          css: '#c8102e',
          unlocked: false,
          equipped: false,
        },
        {
          id: 'noite',
          name: 'Azul-noite',
          how: 'Vença 3 eventos do dia',
          css: '#1b2a6b',
          unlocked: false,
          equipped: false,
        },
        {
          id: 'expedicao',
          name: 'Prata de Expedição',
          how: 'Seja liberado pelo guia de heliski',
          css: '#b8c4cc',
          unlocked: false,
          equipped: false,
        },
        {
          id: 'guia',
          name: 'Branco de Guia',
          how: 'Complete o caderno',
          css: '#f4f6fa',
          unlocked: false,
          equipped: false,
        },
      ],
    });
  });

  it('unknown lesson ids are skipped, in prompt order', () => {
    const notebook = new Notebook(PISTES, [], memoryProfileStore());
    expect(
      buildNotebookView({
        notebook,
        pistes: [],
        lessonIds: ['no-such', 'park'],
        today: TODAY,
      }).lessons,
    ).toEqual([
      { name: 'Primeiros voos', detail: 'Teo · largada da Village Descent', done: false },
    ]);
  });
});

describe('buildLodgeView', () => {
  it("tells today's numbers and tomorrow's chase, with piste names", () => {
    const suggestions: StampStatus[] = [
      stamp('lake-route', 'medal', 'control', 'Medalha', false, 'Chegue em até 1:00.0'),
    ];
    expect(
      buildLodgeView({
        today: TODAY,
        forecastWeather: 'snow',
        dayOver: true,
        runs: 5,
        stamps: 1,
        lessons: 1,
        title: 'Aprendiz',
        suggestions,
        pisteName: (pisteId) => (pisteId === 'lake-route' ? 'Lake Route' : pisteId),
      }),
    ).toEqual({
      today: TODAY,
      forecast: 'nevando · dia de linhas limpas',
      dayOver: true,
      runs: 5,
      stamps: 1,
      lessons: 1,
      title: 'Aprendiz',
      suggestions: [{ piste: 'Lake Route', stamp: suggestions[0] }],
    });
  });

  it('says how tomorrow changes, when it does', () => {
    const view = buildLodgeView({
      today: TODAY,
      forecastWeather: 'snow',
      forecastArc: 'manhã: nevando forte, tarde: nublado',
      dayOver: false,
      runs: 0,
      stamps: 0,
      lessons: 0,
      title: 'Turista',
      suggestions: [],
      pisteName: (pisteId) => pisteId,
    });
    expect(view.forecast).toBe(
      'nevando · dia de linhas limpas (manhã: nevando forte, tarde: nublado)',
    );
  });
});

describe('buildTrailMapLegend', () => {
  // Lift B's highest point is the one nearest the start — its LAST point is
  // the farthest, so this pins "highest point", computed once, not per pass.
  const LIFTS = [
    {
      name: 'Lift A',
      path: [
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 100, z: 0 },
      ],
    },
    {
      name: 'Lift B',
      path: [
        { x: 0, y: 50, z: 0 },
        { x: 5, y: 120, z: 3 },
        { x: 40, y: 60, z: 45 },
      ],
    },
  ];

  it('rows the pistes with access, targets, best and medal', () => {
    const stamps = [
      stamp('lake-route', 'medal', 'control', 'Medalha', false, 'Chegue em até 1:00.0'),
    ];
    expect(
      buildTrailMapLegend({
        pistes: [
          {
            info: {
              id: 'lake-route',
              name: 'Lake Route',
              startRegionId: 'start-lake',
              medals: [60, 70, 90],
            },
            badge: 'green',
            stats: { lengthM: 2400, avgDeg: 12 },
            start: { x: 10, z: 20 },
            stamps,
          },
        ],
        lifts: LIFTS,
        liftRows: [
          { name: 'Lift A', lengthM: 1.2, rideMin: 4 },
          { name: 'Lift B', lengthM: 2.4, rideMin: 8 },
        ],
        score: 4200,
        flakesGot: 7,
        flakesTotal: 20,
        notebookTitle: 'Aprendiz',
        stampCount: 3,
        stampTotal: 8,
        clockLabel: 'Dia 2 · dia',
        bestOf: (pisteId) => (pisteId === 'lake-route' ? 58 : null),
      }),
    ).toEqual({
      pistes: [
        {
          name: 'Lake Route',
          start: { x: 10, z: 20 },
          access: 'Lift mais próximo da largada: Lift B',
          targets: 'Ouro 01:00.000 · Prata 01:10.000 · Bronze 01:30.000',
          badge: 'green',
          lengthKm: 2.4,
          avgDeg: 12,
          best: '00:58.000',
          medal: 'gold',
          stamps,
        },
      ],
      lifts: [
        { name: 'Lift A', lengthM: 1.2, rideMin: 4 },
        { name: 'Lift B', lengthM: 2.4, rideMin: 8 },
      ],
      score: 4200,
      flakes: '❄ 7/20',
      notebook: 'Aprendiz · 3/8 carimbos · Dia 2 · dia',
    });
  });

  it('a start without regions falls back to the portal line', () => {
    expect(
      buildTrailMapLegend({
        pistes: [
          {
            info: {
              id: 'lake-route',
              name: 'Lake Route',
              startRegionId: 'start-lake',
              medals: [60, 70, 90],
            },
            badge: 'green',
            stamps: [],
          },
        ],
        lifts: LIFTS,
        liftRows: [],
        score: 0,
        flakesGot: 0,
        flakesTotal: 0,
        notebookTitle: 'Turista',
        stampCount: 0,
        stampTotal: 8,
        clockLabel: 'Dia 1 · manhã',
        bestOf: () => null,
      }).pistes[0],
    ).toEqual({
      name: 'Lake Route',
      start: undefined,
      access: 'Passe pelo portal de largada para iniciar.',
      targets: 'Ouro 01:00.000 · Prata 01:10.000 · Bronze 01:30.000',
      badge: 'green',
      lengthKm: 0,
      avgDeg: 0,
      best: null,
      medal: null,
      stamps: [],
    });
  });
});

/** A StampStatus fixture with the id/kind wired together. */
function stamp(
  pisteId: string,
  kind: StampStatus['kind'],
  track: StampStatus['track'],
  label: string,
  earned: boolean,
  hint: string,
): StampStatus {
  return { id: `${pisteId}:${kind}`, pisteId, kind, track, label, earned, hint };
}
