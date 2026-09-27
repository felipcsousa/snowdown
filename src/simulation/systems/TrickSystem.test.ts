import { describe, expect, it } from 'vitest';
import { TRICK_SPIN_RATE, TrickSystem, turnRemainder } from './TrickSystem';
import { testPlayerState } from '../../../tests/helpers/testPlayerState';
import type { PlayerState } from '../state/PlayerState';

const DT = 1 / 60;

/** Grounded tick → `airTicks` in the air with `steer` → touchdown. */
function jump(system: TrickSystem, airTicks: number, steer: number): boolean {
  let prev: PlayerState = testPlayerState({ grounded: true });
  let curr: PlayerState = testPlayerState({ grounded: true });
  system.update(prev, curr, { steering: 0, tuck: 0 }, DT, 0);
  for (let i = 0; i < airTicks; i++) {
    prev = { ...curr };
    curr = { ...curr, grounded: false };
    system.update(prev, curr, { steering: steer, tuck: 0 }, DT, i + 1);
  }
  prev = { ...curr };
  curr = { ...curr, grounded: true };
  return system.update(prev, curr, { steering: 0, tuck: 0 }, DT, airTicks + 1);
}

describe('TrickSystem', () => {
  it('turnRemainder folds whole turns', () => {
    expect(turnRemainder(Math.PI * 2 + 0.1)).toBeCloseTo(0.1);
    expect(turnRemainder(-Math.PI * 4 - 0.2)).toBeCloseTo(-0.2);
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
    for (let i = 0; i < 90; i++) system.update(prev, curr, { steering: 1, tuck: 0 }, DT, i);
    expect(curr.trickSpinRad).toBe(0);
  });
});
