import { describe, expect, it } from 'vitest';
import { TRICK_FLIP_RATE, TRICK_SPIN_RATE, TrickSystem, type TrickInput } from './TrickSystem';
import { wrapPi } from '../math';
import { testPlayerState } from '../../../tests/helpers/testPlayerState';
import type { PlayerState } from '../state/PlayerState';

const DT = 1 / 60;

const NEUTRAL: TrickInput = { steering: 0, tuck: 0, frontBackWeight: 0, brake: 0 };

/** Grounded tick → `airTicks` in the air with `air` input → touchdown. */
function jump(
  system: TrickSystem,
  airTicks: number,
  steer: number,
  air: Partial<TrickInput> = {},
): boolean {
  let prev: PlayerState = testPlayerState({ grounded: true });
  let curr: PlayerState = testPlayerState({ grounded: true });
  system.update(prev, curr, NEUTRAL, DT, 0);
  for (let i = 0; i < airTicks; i++) {
    prev = { ...curr };
    curr = { ...curr, grounded: false };
    system.update(prev, curr, { ...NEUTRAL, steering: steer, ...air }, DT, i + 1);
  }
  prev = { ...curr };
  curr = { ...curr, grounded: true };
  return system.update(prev, curr, NEUTRAL, DT, airTicks + 1);
}

const PRE = Math.round(0.25 / DT);

describe('TrickSystem', () => {
  it('wrapPi folds whole turns', () => {
    expect(wrapPi(Math.PI * 2 + 0.1)).toBeCloseTo(0.1);
    expect(wrapPi(-Math.PI * 4 - 0.2)).toBeCloseTo(-0.2);
  });

  it('a held steer over a small bump never spins the rider down', () => {
    const system = new TrickSystem();
    expect(jump(system, 20, 1)).toBe(false); // 0.33 s of air
    expect(system.landings).toHaveLength(0);
  });

  it('a full rotation lands clean as a 360', () => {
    const system = new TrickSystem();
    // Spin starts after 0.25 s: 2π / rate more ticks complete one turn.
    const ticks = Math.round(0.25 / DT) + Math.round((Math.PI * 2) / TRICK_SPIN_RATE / DT) + 1;
    expect(jump(system, ticks, 1)).toBe(false);
    expect(system.landings.at(-1)).toMatchObject({ spinDeg: 360, clean: true });
  });

  it('landing sideways after over half a turn is a wipeout', () => {
    const system = new TrickSystem();
    const ticks = Math.round(0.25 / DT) + Math.round((Math.PI * 1.5) / TRICK_SPIN_RATE / DT);
    expect(jump(system, ticks, 1)).toBe(true);
    expect(system.landings.at(-1)!.clean).toBe(false);
  });

  it('spawn drops are not tricks (arms after first ground contact)', () => {
    const system = new TrickSystem();
    const prev = testPlayerState({ grounded: false });
    const curr = testPlayerState({ grounded: false });
    for (let i = 0; i < 90; i++) system.update(prev, curr, { ...NEUTRAL, steering: 1 }, DT, i);
    expect(curr.trickSpinRad).toBe(0);
  });

  it('tail weight in the air is a backflip; a full one lands clean (and perfect)', () => {
    const system = new TrickSystem();
    const ticks = PRE + Math.round((Math.PI * 2) / TRICK_FLIP_RATE / DT) + 1;
    expect(jump(system, ticks, 0, { frontBackWeight: 1 })).toBe(false);
    expect(system.landings.at(-1)).toMatchObject({ flipDeg: 360, clean: true, perfect: true });
  });

  it('nose weight is a frontflip; a flip that never came round is a crash', () => {
    const system = new TrickSystem();
    const full = PRE + Math.round((Math.PI * 2) / TRICK_FLIP_RATE / DT) + 1;
    jump(system, full, 0, { frontBackWeight: -1 });
    expect(system.landings.at(-1)!.flipDeg).toBe(-360);
    const stub = PRE + Math.round((Math.PI * 0.6) / TRICK_FLIP_RATE / DT);
    expect(jump(system, stub, 0, { frontBackWeight: 1 })).toBe(true);
  });

  it('the grab is picked when it starts: nose / tail / method / indy', () => {
    const cases: Array<[Partial<TrickInput>, string]> = [
      [{}, 'indy'],
      [{ frontBackWeight: -1 }, 'nose'],
      [{ frontBackWeight: 1 }, 'tail'],
      [{ brake: 1 }, 'method'],
    ];
    for (const [air, grab] of cases) {
      const system = new TrickSystem();
      jump(system, 50, 0, { tuck: 1, ...air });
      expect(system.landings.at(-1)).toMatchObject({ grab, flipDeg: 0 });
    }
  });

  it('riding a jib box top counts slide time, scored when leaving it', () => {
    const jib = { a: { x: 0, y: 1, z: 0 }, b: { x: 0, y: 0.5, z: -8 }, halfWidth: 0.6 };
    const system = new TrickSystem([jib]);
    let prev = testPlayerState({ grounded: true });
    for (let i = 0; i < 60; i++) {
      const z = -i * 0.12;
      const curr = testPlayerState({
        grounded: true,
        jibSec: prev.jibSec,
        groundPoint: { x: 0.1, y: 1 + (z / 8) * 0.5, z },
      });
      system.update(prev, curr, NEUTRAL, DT, i);
      prev = curr;
      if (i === 30) expect(curr.jibSec).toBeGreaterThan(0.4);
    }
    const off = testPlayerState({
      grounded: true,
      groundPoint: { x: 0, y: 0, z: -12 },
      jibSec: prev.jibSec,
    });
    system.update(prev, off, NEUTRAL, DT, 61);
    expect(system.landings.at(-1)!.slideSec).toBeGreaterThan(0.9);
  });
});
