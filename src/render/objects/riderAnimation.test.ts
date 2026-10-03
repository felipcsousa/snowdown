import { describe, expect, it } from 'vitest';
import {
  CHAIR_READY_SHARE,
  CHAIR_WAIT_SHARE,
  FALL_ANIM_SEC,
  RECOVER_ANIM_SEC,
  RIDER_CLIPS,
  clipBlendRate,
  fallClips,
  riderAnimTargets,
  bodyPoseWeight,
  clipPlaybackRate,
  type RiderAnimInput,
} from './riderAnimation';
import { DEFAULT_TUNING } from '../../simulation/tuning/SnowboardTuning';

const base: RiderAnimInput = {
  seated: false,
  condition: 'RIDING',
  conditionSec: 5,
  grounded: true,
  airtimeSec: 0,
  grabbing: false,
  // Cruising below the speed crouch: the stance is the plain ride loop.
  speedMs: 6,
  edgeAngleDeg: 0,
  edgePressure: 0,
  brake: 0,
  tuck: 0,
  skatePulse: 0,
};

const sum = (w: Record<string, number>): number => Object.values(w).reduce((a, b) => a + b, 0);

describe('constants vs the simulation clock', () => {
  it('the fall clip completes before the sim’s fall settles', () => {
    // FALL_ANIM_SEC ≤ fallDownSec: the pose reads settled while the tumble
    // finishes (the clip holds its last sample for the remainder).
    expect(FALL_ANIM_SEC).toBeLessThanOrEqual(DEFAULT_TUNING.fallDownSec);
  });
});

describe('riderAnimTargets', () => {
  it('walking eases continuously out of standing at low speed', () => {
    const slow = riderAnimTargets({ ...base, onFoot: true, speedMs: 0.3 });
    expect(slow.weights.walk_carry).toBeGreaterThan(0);
    expect(slow.weights.walk_carry).toBeLessThan(1);
    expect(slow.weights.walk_carry + slow.weights.stand_carry).toBeCloseTo(1);
    expect(slow.loopRate).toBeCloseTo(0.3 / 1.2);
    expect(riderAnimTargets({ ...base, onFoot: true, speedMs: 0 }).loopRate).toBe(0);
  });

  it('a fall owns the pose even if the previous on-foot flag remains set', () => {
    const down = riderAnimTargets({
      ...base,
      onFoot: true,
      condition: 'FALLEN',
      conditionSec: 0.4,
    });
    expect(down.weights.fall).toBe(1);
    expect(down.weights.walk_carry).toBe(0);
  });

  it('getting up runs to its end and nothing follows it', () => {
    const end = riderAnimTargets({ ...base, condition: 'RECOVERING', conditionSec: 1.15 });
    expect(end.weights.recover).toBe(1);
    expect(end.progress.recover).toBeCloseTo(1.15 / RECOVER_ANIM_SEC);
    const past = riderAnimTargets({ ...base, condition: 'RECOVERING', conditionSec: 5 });
    expect(past.progress.recover).toBe(1);
  });

  it('each kind of fall has its own way down and its own way up', () => {
    const clipsOf = (over: Partial<typeof base>): [string, string] => {
      const one = (condition: 'FALLEN' | 'RECOVERING'): string => {
        const w = riderAnimTargets({ ...base, ...over, condition, conditionSec: 0.3 }).weights;
        const on = RIDER_CLIPS.filter((clip) => w[clip] > 0);
        expect(on).toHaveLength(1);
        return on[0]!;
      };
      return [one('FALLEN'), one('RECOVERING')];
    };
    expect(clipsOf({ fallSide: 'heel', fallKind: 'slam' })).toEqual(['fall', 'recover']);
    expect(clipsOf({ fallSide: 'heel', fallKind: 'sit' })).toEqual(['fall_sit', 'recover_sit']);
    // Forward over the toes there is no sitting down: knees and hands.
    expect(clipsOf({ fallSide: 'toe', fallKind: 'sit' })).toEqual(['fall_toe', 'recover_toe']);
    expect(clipsOf({ fallSide: 'toe', fallKind: 'slam' })).toEqual(['fall_toe', 'recover_toe']);
    expect(fallClips(undefined, undefined)).toEqual({ fall: 'fall', recover: 'recover' });
  });

  it('releases a held grab to prepare for nearby snow on descent', () => {
    const near = riderAnimTargets({
      ...base,
      grounded: false,
      airtimeSec: 0.8,
      grabbing: true,
      grab: 'nose',
      verticalSpeedMs: -6,
      heightAboveGround: 0.5,
    });
    expect(near.weights.ride).toBeGreaterThan(0.8);
    expect(near.weights.grab_nose).toBeLessThan(0.2);
    expect(sum(near.weights)).toBeCloseTo(1);
  });

  it('authored contact poses exclude physics offsets proportionally during blends', () => {
    const weights = riderAnimTargets(base).weights;
    const poseWeight = () =>
      bodyPoseWeight(new Map(RIDER_CLIPS.map((clip) => [clip, weights[clip]])));
    expect(poseWeight()).toBe(1);
    weights.ride = 0.25;
    weights.grab = 0.75;
    expect(poseWeight()).toBeCloseTo(0.25);
    weights.ride = 0;
    weights.grab = 0;
    weights.fall_toe = 1;
    expect(poseWeight()).toBe(0);
  });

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

  it('getting up follows the recovery clock', () => {
    const up = riderAnimTargets({ ...base, condition: 'RECOVERING', conditionSec: 0.6 });
    expect(up.weights.recover).toBe(1);
    expect(up.progress.recover).toBeCloseTo(0.5);
  });

  it('on foot: walks with the board, or stands holding it', () => {
    const w = riderAnimTargets({ ...base, onFoot: true, speedMs: 1.7 });
    expect(w.weights.walk_carry).toBe(1);
    expect(w.loopRate).toBeCloseTo(1.7 / 1.2);
    expect(riderAnimTargets({ ...base, onFoot: true, speedMs: 0 }).weights.stand_carry).toBe(1);
  });

  it('speed sinks the stance into a crouch without any tuck input', () => {
    const slow = riderAnimTargets(base).weights;
    const fast = riderAnimTargets({ ...base, speedMs: 24 }).weights;
    expect(slow.tuck).toBe(0);
    expect(fast.tuck).toBeGreaterThan(0.25);
    expect(fast.ride).toBeLessThan(0.75);
  });

  it('a washing-out edge reads as a skid: heel → brake pose, toe → deep toe carve', () => {
    const heel = riderAnimTargets({ ...base, edgeAngleDeg: -10, skid: 1 }).weights;
    expect(heel.brake).toBeGreaterThan(0.6);
    const toe = riderAnimTargets({ ...base, edgeAngleDeg: 10, skid: 1 }).weights;
    expect(toe.carve_toe).toBeGreaterThan(0.6);
    expect(toe.brake).toBe(0);
  });

  it('a pop goes straight to the air pose (no hop delay)', () => {
    const w = riderAnimTargets({ ...base, grounded: false, airtimeSec: 0.04, verticalSpeedMs: 4 });
    expect(w.weights.air).toBe(1);
  });

  it('falling toward close snow, the legs come out of the air pose to spot the landing', () => {
    const air = { ...base, grounded: false, airtimeSec: 0.8, verticalSpeedMs: -6 };
    expect(riderAnimTargets({ ...air, heightAboveGround: 4 }).weights.air).toBe(1);
    const near = riderAnimTargets({ ...air, heightAboveGround: 0.5 }).weights;
    expect(near.ride).toBeGreaterThan(0.8);
    expect(near.air + near.ride).toBeCloseTo(1, 6);
  });

  it('the chair one-shots win over the seat and are scrubbed, not played', () => {
    const wait = riderAnimTargets({ ...base, lift: { kind: 'wait', t: 1 } });
    expect(wait.weights.chair_sit).toBe(1);
    expect(wait.progress.chair_sit).toBeCloseTo(CHAIR_WAIT_SHARE, 6);
    const sat = riderAnimTargets({ ...base, seated: true, lift: { kind: 'sit', t: 1 } });
    expect(sat.weights.seated).toBe(0);
    expect(sat.progress.chair_sit).toBe(1);
    const ready = riderAnimTargets({ ...base, seated: true, lift: { kind: 'ready', t: 0.5 } });
    expect(ready.progress.chair_stand).toBeCloseTo(CHAIR_READY_SHARE / 2, 6);
    const stand = riderAnimTargets({ ...base, lift: { kind: 'stand', t: 0 } });
    expect(stand.weights.chair_stand).toBe(1);
    expect(stand.progress.chair_stand).toBeCloseTo(CHAIR_READY_SHARE, 6);
    expect(clipPlaybackRate('chair_sit', 1, 1)).toBe(0);
    expect(clipPlaybackRate('chair_stand', 1, 1)).toBe(0);
  });

  it('seated overrides everything', () => {
    const w = riderAnimTargets({ ...base, seated: true, condition: 'FALLEN' }).weights;
    expect(w.seated).toBe(1);
  });
});

describe('clipBlendRate', () => {
  it('one-shots hold their pose during fade-out and walking ignores loop noise', () => {
    for (const clip of [
      'fall',
      'fall_toe',
      'fall_sit',
      'recover',
      'recover_toe',
      'recover_sit',
      'skate',
    ] as const) {
      expect(clipPlaybackRate(clip, 1.4, 1.06)).toBe(0);
    }
    expect(clipPlaybackRate('walk_carry', 1.4, 1.06)).toBe(1.4);
    expect(clipPlaybackRate('stand_carry', 0, 1.06)).toBe(1);
    expect(clipPlaybackRate('ride', 1.4, 1.06)).toBeCloseTo(1.484);
  });

  const riding = { condition: 'RIDING' as const, conditionSec: 5, grounded: true, speedMs: 10 };

  it('touchdown pulls out of the air far faster than takeoff blends in', () => {
    expect(clipBlendRate('air', false, riding)).toBeGreaterThan(
      2 * clipBlendRate('air', true, riding),
    );
  });

  it('a brake bites fast and releases slowly', () => {
    expect(clipBlendRate('brake', true, riding)).toBeGreaterThan(
      clipBlendRate('brake', false, riding),
    );
  });

  it('edge changes quicken with speed', () => {
    expect(clipBlendRate('carve_toe', true, { ...riding, speedMs: 20 })).toBeGreaterThan(
      clipBlendRate('carve_toe', true, { ...riding, speedMs: 2 }),
    );
  });

  it('the landing absorption and a fall snap in', () => {
    expect(clipBlendRate('tuck', true, { ...riding, landing: 0.8 })).toBeGreaterThanOrEqual(18);
    expect(
      clipBlendRate('ride', false, { ...riding, condition: 'FALLEN', conditionSec: 0.1 }),
    ).toBeGreaterThanOrEqual(18);
  });
});
