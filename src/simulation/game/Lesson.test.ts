import { describe, expect, it } from 'vitest';
import { testPlayerState } from '../../../tests/helpers/testPlayerState';
import type { PlayerState } from '../state/PlayerState';
import type { TrickLanding } from '../systems/TrickSystem';
import { LESSONS, instructionFor, LessonRun, lessonById, type LessonEvent } from './Lesson';

const DT = 1 / 60;

function rider(over: {
  speed?: number;
  side?: 'heel' | 'toe' | 'none';
  edgeDeg?: number;
  skid?: number;
  grounded?: boolean;
  fallen?: boolean;
}): PlayerState {
  const p = testPlayerState();
  p.velocity.z = -(over.speed ?? 10);
  p.grounded = over.grounded ?? true;
  p.board.edgeSide = over.side ?? 'none';
  p.board.edgeAngleDeg = over.edgeDeg ?? 0;
  p.board.skidRatio = over.skid ?? 0;
  p.condition = over.fallen ? 'FALLEN' : 'RIDING';
  return p;
}

/** Feeds the same state for `sec`, returning every event raised. */
function hold(
  run: LessonRun,
  player: PlayerState,
  sec: number,
  brake = 0,
  landings: TrickLanding[] = [],
): LessonEvent[] {
  const events: LessonEvent[] = [];
  for (let t = 0; t < sec; t += DT) events.push(...run.update(player, brake, landings, DT));
  return events;
}

function landing(over: Partial<TrickLanding> = {}): TrickLanding {
  return {
    tick: 1,
    airtimeSec: 1,
    spinDeg: 0,
    flipDeg: 0,
    grabSec: 0,
    grab: 'none',
    clean: true,
    perfect: false,
    slideSec: 0,
    grade: 'clean',
    quality: 0.5,
    spinSign: 0,
    switchIn: false,
    amplitudeM: 0,
    distanceM: 0,
    featureId: null,
    kickerSize: null,
    landingZone: 'flat',
    lipPop: false,
    grabQuality: 0,
    jibStyle: 'none',
    notes: [],
    ...over,
  } as TrickLanding;
}

const kinds = (events: LessonEvent[]): string[] => events.map((e) => e.kind);
const texts = (events: LessonEvent[]): string[] =>
  events.flatMap((e) => (e.kind === 'feedback' ? [e.text] : []));

describe('Lesson · fundamentos', () => {
  const lesson = lessonById('fundamentos')!;
  const heel = rider({ side: 'heel', edgeDeg: -20 });
  const toe = rider({ side: 'toe', edgeDeg: 20 });

  it('four edge changes pass the linked turns; reading does not', () => {
    const run = new LessonRun(lesson);
    expect(hold(run, rider({}), 5)).toEqual([]);
    const events: LessonEvent[] = [];
    for (const state of [heel, toe, heel, toe, heel]) events.push(...hold(run, state, 1));
    expect(kinds(events)).toEqual(['step-passed']);
    expect(run.view.stepIndex).toBe(1);
  });

  it('too few turns in the window says how many were made', () => {
    const run = new LessonRun(lesson);
    hold(run, heel, 1);
    hold(run, toe, 1);
    const events = hold(run, toe, 20);
    expect(texts(events)).toEqual([
      'Foram 1 de 4 curvas: troque de borda sem esperar a prancha parar.',
    ]);
    expect(run.view.progress).toBe(0);
  });

  it('a flat board or a crawl is not a turn', () => {
    const run = new LessonRun(lesson);
    const flat = rider({ side: 'heel', edgeDeg: -3 });
    const slow = rider({ side: 'toe', edgeDeg: 20, speed: 1 });
    for (const state of [flat, slow, flat, slow, flat, slow]) hold(run, state, 0.5);
    expect(run.view.stepIndex).toBe(0);
    expect(run.view.progress).toBe(0);
  });

  function atCarve(): LessonRun {
    const run = new LessonRun(lesson);
    for (const state of [heel, toe, heel, toe, heel]) hold(run, state, 0.2);
    expect(run.view.title).toBe('Carve limpo');
    return run;
  }

  it('a carve held for three seconds passes; a skid names the skid', () => {
    const run = atCarve();
    hold(run, toe, 2);
    const broken = hold(run, rider({ side: 'toe', edgeDeg: 20, skid: 0.6 }), 0.1);
    expect(texts(broken)[0]).toMatch(/^Derrapou depois de 2\.\d s/);
    expect(kinds(hold(run, toe, 3.1))).toEqual(['step-passed']);
  });

  it('losing speed in the carve is told apart from skidding', () => {
    const run = atCarve();
    hold(run, toe, 1.5);
    const events = hold(run, rider({ side: 'toe', edgeDeg: 20, speed: 3 }), 0.1);
    expect(texts(events)[0]).toMatch(/^Perdeu velocidade/);
  });

  function atStop(): LessonRun {
    const run = atCarve();
    hold(run, toe, 3.1);
    expect(run.view.title).toBe('Frenagem');
    return run;
  }

  it('braking from speed to a stop completes the lesson', () => {
    const run = atStop();
    hold(run, rider({ speed: 10 }), 0.5, 1);
    const events = hold(run, rider({ speed: 0.5 }), 0.1, 1);
    expect(kinds(events)).toEqual(['step-passed', 'completed']);
    expect(run.done).toBe(true);
    expect(hold(run, rider({}), 1)).toEqual([]);
  });

  it('braking too slow, letting go early and stopping late each get their own remark', () => {
    const run = atStop();
    expect(texts(hold(run, rider({ speed: 5 }), DT, 1))[0]).toMatch(/^Freou a 18 km\/h/);
    hold(run, rider({ speed: 10 }), 0.5, 1);
    expect(texts(hold(run, rider({ speed: 6 }), DT, 0))[0]).toMatch(/^Soltou o freio a 22 km\/h/);
    hold(run, rider({ speed: 10 }), 0.5, 1);
    expect(texts(hold(run, rider({ speed: 4 }), 4, 1))[0]).toMatch(
      /^Ainda a 14 km\/h depois de 4 s/,
    );
  });
});

describe('Lesson · park', () => {
  const lesson = lessonById('park')!;
  const still = rider({ speed: 0 });

  it('each step is passed by the landing it asks for', () => {
    const run = new LessonRun(lesson);
    expect(texts(run.update(still, 0, [landing({ airtimeSec: 0.5 })], DT))[0]).toMatch(
      /^Voo de 0\.5 s/,
    );
    expect(kinds(run.update(still, 0, [landing({ airtimeSec: 0.9 })], DT))).toEqual([
      'step-passed',
    ]);
    expect(texts(run.update(still, 0, [landing()], DT))).toEqual([
      'Não houve grab: aperte agachar assim que sair do kicker.',
    ]);
    expect(texts(run.update(still, 0, [landing({ grabSec: 0.2 })], DT))[0]).toMatch(
      /^Grab de 0\.2 s/,
    );
    expect(kinds(run.update(still, 0, [landing({ grabSec: 0.6 })], DT))).toEqual(['step-passed']);
    expect(
      texts(run.update(still, 0, [landing({ quality: 0.4, notes: ['ainda girando'] })], DT)),
    ).toEqual(['Pouso instável (ainda girando): alinhe a prancha com a descida antes de tocar.']);
    expect(kinds(run.update(still, 0, [landing({ grade: 'stomped' })], DT))).toEqual([
      'step-passed',
      'completed',
    ]);
  });

  it('a crash is a failed try; a box slide or a bump is not a try at all', () => {
    const run = new LessonRun(lesson);
    expect(run.update(still, 0, [landing({ slideSec: 1, airtimeSec: 0 })], DT)).toEqual([]);
    expect(run.update(still, 0, [landing({ airtimeSec: 0.2 })], DT)).toEqual([]);
    expect(texts(run.update(still, 0, [landing({ clean: false })], DT))[0]).toMatch(
      /^Caiu no pouso/,
    );
    expect(run.view.stepIndex).toBe(0);
  });
});

describe('Lesson · avançado', () => {
  it('asks for a faster carve, quicker turns and a full spin', () => {
    const run = new LessonRun(lessonById('avancado')!);
    const toeFast = rider({ side: 'toe', edgeDeg: 25, speed: 14 });
    const heelFast = rider({ side: 'heel', edgeDeg: -25, speed: 14 });
    // The beginner's carve speed is not enough here.
    hold(run, rider({ side: 'toe', edgeDeg: 25, speed: 10 }), 5);
    expect(run.view.stepIndex).toBe(0);
    expect(kinds(hold(run, toeFast, 4.1))).toEqual(['step-passed']);
    const turns: LessonEvent[] = [];
    for (const state of [heelFast, toeFast, heelFast, toeFast, heelFast, toeFast, heelFast]) {
      turns.push(...hold(run, state, 0.5));
    }
    expect(kinds(turns)).toEqual(['step-passed']);
    const still = rider({ speed: 0 });
    expect(texts(run.update(still, 0, [landing({ spinDeg: 0 })], DT))[0]).toMatch(
      /^Não completou o giro/,
    );
    expect(kinds(run.update(still, 0, [landing({ spinDeg: 360 })], DT))).toEqual([
      'step-passed',
      'completed',
    ]);
  });
});

describe('Lesson catalogue', () => {
  it('every lesson has steps and a unique id', () => {
    expect(new Set(LESSONS.map((l) => l.id)).size).toBe(LESSONS.length);
    for (const lesson of LESSONS) expect(lesson.steps.length).toBeGreaterThan(0);
  });

  it('every stored instruction is derived from its step spec', () => {
    for (const lesson of LESSONS) {
      for (const step of lesson.steps) {
        expect(step.instruction).toBe(instructionFor(step.spec));
      }
    }
  });

  it('instructionFor reads the numbers back out of the spec', () => {
    expect(instructionFor({ kind: 'linked-turns', turns: 5, windowSec: 24 })).toBe(
      'Faça 5 curvas seguidas, trocando de borda sem parar entre elas.',
    );
    expect(instructionFor({ kind: 'linked-turns', turns: 5, windowSec: 12 })).toBe(
      'Faça 5 trocas de borda em 12 segundos, sem cair.',
    );
    expect(instructionFor({ kind: 'carve', holdSec: 2, minSpeedMs: 8 })).toBe(
      'Segure uma curva na borda por 2 segundos, sem derrapar.',
    );
    expect(instructionFor({ kind: 'carve', holdSec: 2, minSpeedMs: 11.1 })).toBe(
      'Segure uma curva na borda por 2 segundos acima de 40 km/h.',
    );
    expect(instructionFor({ kind: 'stop', fromSpeedMs: 8, withinSec: 6 })).toBe(
      'Ganhe velocidade e freie até parar em menos de 6 segundos.',
    );
    expect(instructionFor({ kind: 'air', minAirSec: 1.2 })).toBe(
      'Segure o salto para carregar e solte na ponta do kicker.',
    );
    expect(instructionFor({ kind: 'spin', minDeg: 540 })).toBe(
      'Gire 540° num salto e pouse de pé.',
    );
  });
});
