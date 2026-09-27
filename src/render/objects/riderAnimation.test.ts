import { describe, expect, it } from 'vitest';
import { RIDER_CLIPS, riderAnimTargets, type RiderAnimInput } from './riderAnimation';

const base: RiderAnimInput = {
  seated: false,
  condition: 'RIDING',
  conditionSec: 5,
  grounded: true,
  airtimeSec: 0,
  grabbing: false,
  speedMs: 12,
  edgeAngleDeg: 0,
  edgePressure: 0,
  brake: 0,
  tuck: 0,
  skatePulse: 0,
};

const sum = (w: Record<string, number>): number => Object.values(w).reduce((a, b) => a + b, 0);

describe('riderAnimTargets', () => {
  it('weights always sum to 1 and are non-negative', () => {
    const cases: Array<Partial<RiderAnimInput>> = [
      {},
      { edgeAngleDeg: 40, edgePressure: 1 },
      { edgeAngleDeg: -20, brake: 0.5, tuck: 0.7 },
      { skatePulse: 0.6, brake: 1 },
      { grounded: false, airtimeSec: 0.5 },
      { condition: 'FALLEN', conditionSec: 0.2 },
      { seated: true },
    ];
    for (const c of cases) {
      const { weights } = riderAnimTargets({ ...base, ...c });
      expect(sum(weights)).toBeCloseTo(1, 6);
      for (const clip of RIDER_CLIPS) expect(weights[clip]).toBeGreaterThanOrEqual(0);
    }
  });

  it('cruising flat base is the ride loop', () => {
    expect(riderAnimTargets(base).weights.ride).toBe(1);
  });

  it('positive edge carves toe side, negative heel side', () => {
    const toe = riderAnimTargets({ ...base, edgeAngleDeg: 40, edgePressure: 1 }).weights;
    expect(toe.carve_toe).toBeCloseTo(1);
    expect(toe.carve_heel).toBe(0);
    const heel = riderAnimTargets({ ...base, edgeAngleDeg: -40, edgePressure: 1 }).weights;
    expect(heel.carve_heel).toBeCloseTo(1);
  });

  it('no carve pose at a standstill', () => {
    const w = riderAnimTargets({ ...base, speedMs: 0, edgeAngleDeg: 40 }).weights;
    expect(w.carve_toe).toBe(0);
    expect(w.ride).toBe(1);
  });

  it('brake takes priority over carve and skate over brake', () => {
    const w = riderAnimTargets({ ...base, edgeAngleDeg: 40, brake: 1 }).weights;
    expect(w.brake).toBe(1);
    const s = riderAnimTargets({ ...base, brake: 1, skatePulse: 0.9 }).weights;
    expect(s.skate).toBe(1);
    expect(s.brake).toBe(0);
  });

  it('skate clip time follows the push pulse', () => {
    const early = riderAnimTargets({ ...base, skatePulse: 1 }).progress.skate!;
    const late = riderAnimTargets({ ...base, skatePulse: 0.3 }).progress.skate!;
    expect(early).toBe(0);
    expect(late).toBeGreaterThan(early);
  });

  it('air after a short delay, grab when the trick grab is held', () => {
    expect(riderAnimTargets({ ...base, grounded: false, airtimeSec: 0.05 }).weights.ride).toBe(1);
    expect(riderAnimTargets({ ...base, grounded: false, airtimeSec: 0.4 }).weights.air).toBe(1);
    expect(
      riderAnimTargets({ ...base, grounded: false, airtimeSec: 0.4, grabbing: true }).weights.grab,
    ).toBe(1);
  });

  it('each grab kind plays its own clip', () => {
    const air = { ...base, grounded: false, airtimeSec: 0.5, grabbing: true };
    expect(riderAnimTargets({ ...air, grab: 'nose' }).weights.grab_nose).toBe(1);
    expect(riderAnimTargets({ ...air, grab: 'tail' }).weights.grab_tail).toBe(1);
    expect(riderAnimTargets({ ...air, grab: 'method' }).weights.grab_method).toBe(1);
    expect(riderAnimTargets({ ...air, grab: 'indy' }).weights.grab).toBe(1);
  });

  it('fall and recover are state-driven one-shots', () => {
    const f = riderAnimTargets({ ...base, condition: 'FALLEN', conditionSec: 0.35 });
    expect(f.weights.fall).toBe(1);
    expect(f.progress.fall).toBeCloseTo(0.5);
    const done = riderAnimTargets({ ...base, condition: 'FALLEN', conditionSec: 3 });
    expect(done.progress.fall).toBe(1);
    const r = riderAnimTargets({ ...base, condition: 'RECOVERING', conditionSec: 0.6 });
    expect(r.weights.recover).toBe(1);
    expect(r.progress.recover).toBeCloseTo(0.5);
  });

  it('toe-edge falls pitch forward and recover from the knees', () => {
    const f = riderAnimTargets({
      ...base,
      condition: 'FALLEN',
      conditionSec: 0.2,
      fallSide: 'toe',
    });
    expect(f.weights.fall_toe).toBe(1);
    expect(f.weights.fall).toBe(0);
    const r = riderAnimTargets({
      ...base,
      condition: 'RECOVERING',
      conditionSec: 0.2,
      fallSide: 'toe',
    });
    expect(r.weights.recover_toe).toBe(1);
  });

  it('steering leads the edge: the body commits to the turn first', () => {
    const w = riderAnimTargets({ ...base, edgeAngleDeg: 2, steer: -1 }).weights;
    expect(w.carve_heel).toBeGreaterThan(0.4);
    // once the edge is over, the edge side rules
    const w2 = riderAnimTargets({ ...base, edgeAngleDeg: 40, steer: -0.2 }).weights;
    expect(w2.carve_toe).toBeGreaterThan(0.65);
    expect(w2.carve_heel).toBe(0);
  });

  it('a landing compresses the legs', () => {
    const w = riderAnimTargets({ ...base, landing: 0.8 }).weights;
    expect(w.tuck).toBeCloseTo(0.8);
  });

  it('getting up is followed by shaking the snow off', () => {
    const up = riderAnimTargets({ ...base, condition: 'RECOVERING', conditionSec: 0.6 });
    expect(up.weights.recover).toBe(1);
    const shake = riderAnimTargets({ ...base, condition: 'RECOVERING', conditionSec: 1.8 });
    expect(shake.weights.shake).toBe(1);
    expect(shake.progress.shake).toBeCloseTo(0.5);
  });

  it('on foot: walks with the board, or stands holding it', () => {
    const w = riderAnimTargets({ ...base, onFoot: true, speedMs: 1.7 });
    expect(w.weights.walk_carry).toBe(1);
    expect(w.loopRate).toBeCloseTo(1.7 / 1.2);
    expect(riderAnimTargets({ ...base, onFoot: true, speedMs: 0 }).weights.stand_carry).toBe(1);
  });

  it('seated overrides everything', () => {
    const w = riderAnimTargets({ ...base, seated: true, condition: 'FALLEN' }).weights;
    expect(w.seated).toBe(1);
  });
});
