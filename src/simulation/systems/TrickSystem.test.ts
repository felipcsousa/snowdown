import { describe, expect, it } from 'vitest';
import {
  SPIN_STOP,
  TRICK_FLIP_RATE,
  TrickSystem,
  type TrickInput,
  type TrickLanding,
} from './TrickSystem';
import { wrapPi } from '../math';
import { testPlayerState } from '../../../tests/helpers/testPlayerState';
import type { PlayerState } from '../state/PlayerState';
import type { JibDefinition, KickerDefinition } from '../mountain/MountainDefinition';

const DT = 1 / 60;
const TWO_PI = Math.PI * 2;

const NEUTRAL: TrickInput = { steering: 0, tuck: 0, frontBackWeight: 0, brake: 0 };

interface JumpOpts {
  /** Air input per air tick (index, current state) → input. */
  air?: (i: number, s: PlayerState) => Partial<TrickInput>;
  /** Steering held on the snow before takeoff (wind-up), for `windUpTicks`. */
  windUp?: number;
  windUpTicks?: number;
  /** Takeoff/landing positions (kicker tests). */
  from?: { x: number; y: number; z: number };
  to?: { x: number; y: number; z: number };
  /** Touchdown input (grab still held → late release). */
  touchdown?: Partial<TrickInput>;
  /** Air ticks spent falling close to the snow (spotting window). */
  fallingTail?: number;
  onPop?: (s: TrickSystem) => void;
  state?: Partial<PlayerState>;
}

/** Ground run-up → `airTicks` in the air → touchdown. */
function jump(system: TrickSystem, airTicks: number, opts: JumpOpts = {}) {
  const from = opts.from ?? { x: 0, y: 0, z: 0 };
  const to = opts.to ?? from;
  let prev: PlayerState = testPlayerState({ grounded: true, ...opts.state });
  let curr: PlayerState = testPlayerState({ grounded: true, ...opts.state });
  for (let i = 0; i < (opts.windUpTicks ?? 1); i++) {
    prev = { ...curr };
    curr = { ...curr, groundPoint: { ...from }, position: { ...from, y: from.y + 1 } };
    system.update(prev, curr, { ...NEUTRAL, steering: opts.windUp ?? 0 }, DT, i);
  }
  opts.onPop?.(system);
  let lastSpin = 0;
  const tail = opts.fallingTail ?? 0;
  for (let i = 0; i < airTicks; i++) {
    prev = { ...curr };
    const f = (i + 1) / airTicks;
    const falling = i >= airTicks - tail;
    curr = {
      ...curr,
      grounded: false,
      position: {
        x: from.x + (to.x - from.x) * f,
        y: from.y + 1 + Math.sin(Math.PI * f) * 3,
        z: from.z + (to.z - from.z) * f,
      },
      velocity: { x: 0, y: falling ? -4 : 0, z: -10 },
      distanceFromGround: falling ? 1 : 4,
    };
    system.update(prev, curr, { ...NEUTRAL, ...(opts.air?.(i, curr) ?? {}) }, DT, 100 + i);
    lastSpin = curr.trickSpinRad;
  }
  prev = { ...curr };
  curr = {
    ...curr,
    grounded: true,
    position: { ...to, y: to.y + 1 },
    groundPoint: { ...to },
  };
  const botched = system.update(prev, curr, { ...NEUTRAL, ...opts.touchdown }, DT, 100 + airTicks);
  return { botched, landing: system.landings.at(-1), lastSpin, state: curr };
}

/** Steers until the spin, left to stop, would come to rest at `target`. */
function plannedSpin(target: number) {
  let prevSpin = 0;
  let released = false;
  return (_i: number, s: PlayerState): Partial<TrickInput> => {
    const rate = (s.trickSpinRad - prevSpin) / DT;
    prevSpin = s.trickSpinRad;
    if (!released && s.trickSpinRad + rate / SPIN_STOP >= target - 0.05) released = true;
    return { steering: released ? 0 : 1 };
  };
}

describe('TrickSystem — air', () => {
  it('wrapPi folds whole turns', () => {
    expect(wrapPi(TWO_PI + 0.1)).toBeCloseTo(0.1);
    expect(wrapPi(-Math.PI * 4 - 0.2)).toBeCloseTo(-0.2);
  });

  it('a held steer over a small bump never spins the rider down', () => {
    const system = new TrickSystem();
    expect(jump(system, 20, { air: () => ({ steering: 1 }) }).botched).toBe(false);
    expect(system.landings).toHaveLength(0);
  });

  it('spawn drops are not tricks (arms after first ground contact)', () => {
    const system = new TrickSystem();
    const prev = testPlayerState({ grounded: false });
    const curr = testPlayerState({ grounded: false });
    for (let i = 0; i < 90; i++) system.update(prev, curr, { ...NEUTRAL, steering: 1 }, DT, i);
    expect(curr.trickSpinRad).toBe(0);
  });

  it('a planned 360 — let go early, spotted in — is stomped', () => {
    const system = new TrickSystem();
    const { botched, landing } = jump(system, 90, { air: plannedSpin(TWO_PI), fallingTail: 20 });
    expect(botched).toBe(false);
    expect(landing).toMatchObject({ spinDeg: 360, grade: 'stomped', clean: true });
    expect(landing!.quality).toBeGreaterThan(0.8);
  });

  it('the same 360 still whipping round at touchdown is not the same trick', () => {
    // Find the air time where a held steer comes down square-ish on 360.
    let held: TrickLanding | undefined;
    for (let ticks = 50; ticks < 120 && !held; ticks++) {
      const r = jump(new TrickSystem(), ticks, { air: () => ({ steering: 1 }) });
      if (Math.abs(r.lastSpin - TWO_PI) < 0.3) held = r.landing;
    }
    expect(held).toBeDefined();
    expect(held!.spinDeg).toBe(360);
    expect(held!.grade).not.toBe('stomped');
    expect(held!.notes).toContain('ainda girando');
    const planned = jump(new TrickSystem(), 90, { air: plannedSpin(TWO_PI), fallingTail: 20 });
    expect(planned.landing!.quality).toBeGreaterThan(held!.quality + 0.2);
  });

  it('winding up on the approach throws the spin: same air, more rotation', () => {
    const air = {
      air: () => ({ steering: 1 }),
      onPop: (s: TrickSystem) => s.notePopRelease(0.3, false, false),
    };
    const cold = jump(new TrickSystem(), 40, air);
    const wound = jump(new TrickSystem(), 40, { ...air, windUp: 1, windUpTicks: 40 });
    expect(wound.lastSpin).toBeGreaterThan(cold.lastSpin + 0.8);
  });

  it('landing sideways after over half a turn is a wipeout', () => {
    const system = new TrickSystem();
    const { botched, landing } = jump(system, 90, { air: plannedSpin(Math.PI * 1.5) });
    expect(botched).toBe(true);
    expect(landing).toMatchObject({ clean: false, grade: 'crash' });
  });

  it('tail weight is a backflip; nose weight a frontflip; a stub is a crash', () => {
    let prev = 0;
    let released = false;
    const planned = (_i: number, s: PlayerState): Partial<TrickInput> => {
      const rate = (s.trickFlipRad - prev) / DT;
      prev = s.trickFlipRad;
      if (!released && s.trickFlipRad + rate / SPIN_STOP >= TWO_PI - 0.05) released = true;
      return { frontBackWeight: released ? 0 : 1 };
    };
    const back = jump(new TrickSystem(), 100, { air: planned, fallingTail: 20 });
    expect(back.landing).toMatchObject({ flipDeg: 360, clean: true });
    const stubTicks = Math.round((Math.PI * 0.6) / TRICK_FLIP_RATE / DT) + 20;
    const stub = jump(new TrickSystem(), stubTicks, { air: () => ({ frontBackWeight: -1 }) });
    expect(stub.botched).toBe(true);
  });

  it('the grab is picked when it starts: nose / tail / method / indy', () => {
    const cases: Array<[Partial<TrickInput>, string]> = [
      [{}, 'indy'],
      [{ frontBackWeight: -1 }, 'nose'],
      [{ frontBackWeight: 1 }, 'tail'],
      [{ brake: 1 }, 'method'],
    ];
    for (const [air, grab] of cases) {
      const { landing } = jump(new TrickSystem(), 50, {
        air: (i) => (i < 35 ? { tuck: 1, ...air } : {}),
      });
      expect(landing).toMatchObject({ grab, flipDeg: 0, lateRelease: false });
      expect(landing!.grabQuality).toBeGreaterThan(0.6);
    }
  });

  it('grabbing into the landing is a late release: noted and graded down', () => {
    const on = jump(new TrickSystem(), 60, {
      air: () => ({ tuck: 1 }),
      touchdown: { tuck: 1 },
    });
    const off = jump(new TrickSystem(), 60, { air: (i) => (i < 40 ? { tuck: 1 } : {}) });
    expect(on.landing).toMatchObject({ lateRelease: true });
    expect(on.landing!.notes).toContain('soltou tarde');
    expect(on.landing!.quality).toBeLessThan(off.landing!.quality - 0.25);
  });

  it('a sketchy landing stays up but scrubs speed', () => {
    // Late release + whipping spin + knuckle-free: sketchy, not a crash.
    let r;
    for (let ticks = 50; ticks < 120; ticks++) {
      r = jump(new TrickSystem(), ticks, {
        air: () => ({ steering: 1, tuck: 1 }),
        touchdown: { tuck: 1 },
      });
      if (r.landing?.grade === 'sketchy') break;
    }
    expect(r!.landing!.grade).toBe('sketchy');
    expect(r!.botched).toBe(false);
    expect(Math.abs(r!.state.velocity.z)).toBeLessThan(9);
    expect(r!.state.landingGrade).toBe('sketchy');
  });

  it('takeoff switch and the spin sense are reported (FS/BS naming)', () => {
    const { landing } = jump(new TrickSystem(), 90, {
      air: plannedSpin(TWO_PI),
      fallingTail: 20,
      state: { velocity: { x: 0, y: 0, z: 10 } }, // board forward −Z: tail-first
    });
    expect(landing).toMatchObject({ switchIn: true, spinSign: 1 });
  });
});

describe('TrickSystem — kickers', () => {
  const kicker: KickerDefinition = {
    id: 'k1',
    pisteId: 'p',
    size: 'M',
    origin: { x: 0, y: 0, z: 0 },
    dirX: 0,
    dirZ: -1,
    length: 10,
    width: 9,
    height: 2.1,
    lip: { x: 0, y: 2.1, z: -10 },
    deckHeight: 1.5,
    deckLength: 7,
    landingLength: 16,
    sweetFromM: 9,
    sweetToM: 30,
    approachM: 60,
  };

  it('a lip-timed pop off a kicker into the sweet spot: context and zone reported', () => {
    const system = new TrickSystem([], [kicker]);
    const { landing } = jump(system, 70, {
      from: { x: 0, y: 2, z: -9.5 },
      to: { x: 0, y: -4, z: -10 - 18 },
      onPop: (s) => s.notePopRelease(0.35, true, false),
    });
    expect(landing).toMatchObject({
      featureId: 'k1',
      kickerSize: 'M',
      lipPop: true,
      landingZone: 'sweet',
    });
    expect(landing!.notes).toContain('pop na lip');
  });

  it('coming up short onto the knuckle costs the landing', () => {
    const sweet = jump(new TrickSystem([], [kicker]), 70, {
      from: { x: 0, y: 2, z: -9.5 },
      to: { x: 0, y: -4, z: -28 },
    });
    const short = jump(new TrickSystem([], [kicker]), 70, {
      from: { x: 0, y: 2, z: -9.5 },
      to: { x: 0, y: 1.5, z: -14 },
    });
    expect(short.landing).toMatchObject({ landingZone: 'knuckle' });
    expect(short.landing!.notes).toContain('knuckle');
    expect(short.landing!.quality).toBeLessThan(sweet.landing!.quality - 0.3);
  });
});

describe('TrickSystem — jibs', () => {
  const jib: JibDefinition = {
    id: 'j1',
    kind: 'box',
    a: { x: 0, y: 1, z: 0 },
    b: { x: 0, y: 0.5, z: -8 },
    halfWidth: 0.6,
  };

  /** Slides down the box at lateral offset `x(i)`; then steps off the end. */
  function slide(
    system: TrickSystem,
    x: (i: number) => number,
    over: Partial<PlayerState> = {},
    ticks = 70,
  ) {
    let prev = testPlayerState({ grounded: true, ...over });
    let fell = false;
    for (let i = 0; i < ticks; i++) {
      const z = -i * 0.12;
      const curr: PlayerState = {
        ...prev,
        ...over,
        groundPoint: { x: x(i), y: 1 + (z / 8) * 0.5, z },
      };
      fell = system.update(prev, curr, NEUTRAL, DT, i) || fell;
      prev = curr;
    }
    const off = { ...prev, groundPoint: { x: 0, y: 0, z: -12 } };
    system.update(prev, off, NEUTRAL, DT, ticks + 1);
    return { fell, landing: system.landings.at(-1) };
  }

  it('a centred, flat 50-50 to the end is a clean slide, scored on exit', () => {
    const { landing } = slide(new TrickSystem([jib]), () => 0.02);
    expect(landing).toMatchObject({ jibStyle: '50-50', featureId: 'j1', clean: true });
    expect(landing!.slideSec).toBeGreaterThan(0.9);
    expect(landing!.quality).toBeGreaterThan(0.75);
  });

  it('board across the box is a boardslide', () => {
    const { landing } = slide(new TrickSystem([jib]), () => 0, {
      boardForward: { x: 1, y: 0, z: 0 },
    });
    expect(landing!.jibStyle).toBe('boardslide');
  });

  it('riding the edge of the box off-centre rates lower than centred', () => {
    const centred = slide(new TrickSystem([jib]), () => 0);
    const edgy = slide(new TrickSystem([jib]), () => 0.45);
    expect(edgy.landing!.quality).toBeLessThan(centred.landing!.quality - 0.2);
  });

  it('a caught edge on the box throws the rider off (a fall)', () => {
    const r = slide(new TrickSystem([jib]), () => 0.3, {
      board: { ...testPlayerState().board, edgeAngleDeg: 30 },
    });
    expect(r.fell).toBe(true);
  });
});
