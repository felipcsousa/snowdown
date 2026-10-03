import type { TrickLanding } from '../systems/TrickSystem';
import { describe, expect, it } from 'vitest';
import {
  GameSession,
  medalFor,
  spinSide,
  trickName,
  trickPoints,
  type RecordStore,
} from './GameSession';
import { testPlayerState } from '../../../tests/helpers/testPlayerState';
import { createRunStats } from '../runs/RunStats';
import type { CompletedRun } from '../runs/RunSystem';

const PISTES = [
  { id: 'red', name: 'Summit Line', startRegionId: 'start-red', medals: [60, 70, 90] as const },
];

function memoryRecords(): RecordStore & { data: Map<string, number> } {
  const data = new Map<string, number>();
  return {
    data,
    best: (id) => data.get(id) ?? null,
    save: (id, t) => void data.set(id, t),
  };
}

function run(timeSec: number): CompletedRun {
  const stats = createRunStats();
  stats.timeSec = timeSec;
  return {
    index: 1,
    startRegionId: 'start-red',
    startTick: 0,
    finishTick: 1,
    elapsedTicks: Math.round(timeSec * 60),
    stats,
    route: [],
    routeDescription: '',
  };
}

function landing(over: Partial<TrickLanding> = {}): TrickLanding {
  return {
    tick: 1,
    airtimeSec: 1.0,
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
    landingZone: 'none',
    lipPop: false,
    grabQuality: 0.5,
    lateRelease: false,
    jibStyle: 'none',
    notes: [],
    ...over,
  };
}

describe('GameSession', () => {
  it('medal ladder follows the targets', () => {
    expect(medalFor(59, [60, 70, 90])).toBe('gold');
    expect(medalFor(65, [60, 70, 90])).toBe('silver');
    expect(medalFor(88, [60, 70, 90])).toBe('bronze');
    expect(medalFor(91, [60, 70, 90])).toBeNull();
  });

  it('finishing a run awards the medal bonus and keeps the best time', () => {
    const records = memoryRecords();
    const session = new GameSession(PISTES, [], records);
    const first = session.onRunFinished(run(75));
    expect(first.medal).toBe('bronze');
    expect(first.newRecord).toBe(true);
    expect(first.previousBestSec).toBeNull();
    expect(records.data.get('red')).toBe(75);
    const second = session.onRunFinished(run(58));
    expect(second.medal).toBe('gold');
    expect(second.bestSec).toBe(58);
    // Read BEFORE the new record was saved — the record day-event's yardstick.
    expect(second.previousBestSec).toBe(75);
    const third = session.onRunFinished(run(80));
    expect(third.newRecord).toBe(false);
    expect(third.previousBestSec).toBe(58);
    expect(records.data.get('red')).toBe(58);
    expect(session.score).toBe(400 + 1500 + 400);
  });

  it('clean tricks build a combo; a wipeout resets it', () => {
    const session = new GameSession(PISTES, [], memoryRecords());
    const air = landing({ airtimeSec: 1.0, spinDeg: 360 });
    session.onTrickLanding(air);
    expect(session.combo).toBe(2);
    const after1 = session.score;
    // A different feature: no repetition penalty, only the combo.
    session.onTrickLanding({ ...air, featureId: 'other' });
    expect(session.score - after1).toBe(trickPoints(air) * 2);
    session.onTrickLanding({ ...air, clean: false });
    expect(session.combo).toBe(1);
    expect(session.toasts.at(-1)!.tone).toBe('fail');
  });

  it('collects each token once, only when close', () => {
    const tokens = [{ id: 7, position: { x: 0, y: 1, z: 0 }, air: false }];
    const session = new GameSession(PISTES, tokens, memoryRecords());
    session.update(testPlayerState({ position: { x: 10, y: 1, z: 0 } }), 1 / 60, true);
    expect(session.collected.size).toBe(0);
    session.update(testPlayerState({ position: { x: 1, y: 1, z: 0 } }), 1 / 60, true);
    session.update(testPlayerState({ position: { x: 0, y: 1, z: 0 } }), 1 / 60, true);
    expect([...session.collected]).toEqual([7]);
    expect(session.score).toBe(100);
  });

  it('names tricks like a rider would', () => {
    expect(trickName(landing({ airtimeSec: 0.8, spinDeg: 720, grabSec: 0.5, grab: 'indy' }))).toBe(
      '720 Indy',
    );
    expect(trickName(landing({ airtimeSec: 1.6 }))).toBe('Big Air');
    expect(trickName(landing({ flipDeg: 360, grabSec: 0.4, grab: 'method' }))).toBe(
      'Backflip Method',
    );
    expect(trickName(landing({ flipDeg: -720 }))).toBe('Double Frontflip');
    expect(trickName(landing({ spinDeg: 360, grabSec: 0.5, grab: 'nose' }))).toBe('360 Nose Grab');
    expect(trickName(landing({ airtimeSec: 0, slideSec: 1.2 }))).toBe('Boardslide');
    expect(trickName(landing({ airtimeSec: 0, slideSec: 1.2, jibStyle: '50-50' }))).toBe('50-50');
    expect(
      trickName(
        landing({ airtimeSec: 0, slideSec: 1, jibStyle: 'tail-press', notes: ['pop out'] }),
      ),
    ).toBe('Tail Press Pop Out');
  });

  it('frontside / backside follows the spin sense, the stance and a switch takeoff', () => {
    const cw = landing({ spinDeg: 360, spinSign: 1 });
    expect(spinSide(cw, 'regular')).toBe('BS');
    expect(spinSide(cw, 'goofy')).toBe('FS');
    expect(spinSide({ ...cw, switchIn: true }, 'regular')).toBe('FS');
    expect(
      trickName(
        landing({ spinDeg: 540, spinSign: -1, switchIn: true, grabSec: 0.5, grab: 'indy' }),
      ),
    ).toBe('Switch BS 540 Indy');
  });

  it('harder tricks score more; stomped multiplies, sketchy halves', () => {
    const indy = trickPoints(landing({ grabSec: 0.5, grab: 'indy' }));
    const method = trickPoints(landing({ grabSec: 0.5, grab: 'method' }));
    expect(method).toBeGreaterThan(indy);
    const flip = landing({ flipDeg: 360 });
    expect(trickPoints(flip)).toBeGreaterThan(trickPoints(landing({ spinDeg: 360 })));
    const stomped = trickPoints({ ...flip, grade: 'stomped', quality: 1 });
    const sketchy = trickPoints({ ...flip, grade: 'sketchy', quality: 0.3 });
    expect(stomped).toBeGreaterThan(trickPoints(flip) * 1.4);
    expect(sketchy).toBeLessThan(trickPoints(flip) * 0.7);
  });

  it('context pays: switch, a bigger kicker, a lip pop, amplitude, a long-held grab', () => {
    const base = landing({ spinDeg: 360 });
    for (const over of [
      { switchIn: true },
      { kickerSize: 'L' as const },
      { lipPop: true },
      { amplitudeM: 4 },
    ]) {
      expect(trickPoints({ ...base, ...over })).toBeGreaterThan(trickPoints(base));
    }
    const short = landing({ grabSec: 0.5, grab: 'indy', grabQuality: 0.2 });
    expect(trickPoints({ ...short, grabQuality: 1 })).toBeGreaterThan(trickPoints(short));
  });

  it('repeating the same trick on the same feature pays less', () => {
    const session = new GameSession(PISTES, [], memoryRecords());
    const air = landing({ spinDeg: 360, featureId: 'k1' });
    session.onTrickLanding(air);
    const first = session.score;
    session.combo = 1;
    session.onTrickLanding(air);
    expect(session.score - first).toBeLessThan(first * 0.7);
    expect(session.toasts.at(-1)!.detail).toContain('repetido');
  });

  it('a sketchy landing scores but breaks the combo', () => {
    const session = new GameSession(PISTES, [], memoryRecords());
    session.onTrickLanding(landing({ spinDeg: 360 }));
    expect(session.combo).toBe(2);
    session.onTrickLanding(landing({ spinDeg: 360, grade: 'sketchy', featureId: 'x' }));
    expect(session.combo).toBe(1);
    expect(session.toasts.at(-1)!.title).toMatch(/^Sketchy/);
  });

  it('a jib slide scores by time and style and joins the combo', () => {
    const session = new GameSession(PISTES, [], memoryRecords());
    session.onTrickLanding(
      landing({ airtimeSec: 0, slideSec: 1.5, jibStyle: '50-50', quality: 0.5 }),
    );
    expect(session.score).toBe(Math.round((200 + 900) * 1.0));
    expect(session.combo).toBe(2);
    const board = trickPoints(
      landing({ airtimeSec: 0, slideSec: 1.5, jibStyle: 'boardslide', quality: 0.5 }),
    );
    expect(board).toBeGreaterThan(1100);
  });
});

describe('GameSession notebook feed', () => {
  it('reports the trick points of the run apart from pickups and the medal bonus', () => {
    const session = new GameSession(
      PISTES,
      [{ id: 1, position: { x: 0, y: 0, z: 0 }, air: false, pisteId: 'red' }],
      memoryRecords(),
    );
    session.onTrickLanding(landing({ spinDeg: 360 }));
    session.onRunStarted('start-red');
    session.update(testPlayerState(), 1 / 60, true);
    session.onTrickLanding(landing({ spinDeg: 360, featureId: 'kicker-a' }));
    const result = session.onRunFinished(run(58));
    expect(session.pickups.map((token) => token.id)).toEqual([1]);
    expect(result.trickScore).toBeGreaterThan(0);
    expect(result.runScore).toBeGreaterThan(result.trickScore + 1500);
  });
});
