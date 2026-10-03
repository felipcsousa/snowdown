import { describe, expect, it } from 'vitest';
import { playerShare, riderAims, type RiderPose } from './crowdRiders';

const pose = (over: Partial<RiderPose>): RiderPose => ({
  x: 0,
  z: 0,
  dirX: 1,
  dirZ: 0,
  mode: 'ride',
  speed: 8,
  push: 0,
  ...over,
});

const weights = (pose: RiderPose, carve = 0, queueClip = 'queue_idle') =>
  Object.fromEntries(riderAims(pose, carve, queueClip).aims.map((a) => [a.clip, a.weight]));

describe('riderAims', () => {
  it('waiting leans on the queue clip (the crowd rides it standing)', () => {
    const plan = riderAims(pose({ mode: 'wait' }), 0, 'queue_idle');
    expect(plan.aims).toEqual([{ clip: 'queue_idle', weight: 1 }]);
    expect(plan.scrubClip).toBeNull();
    expect(plan.blend).toBe(9);
  });

  it('skating holds the skate clip at the push-cycle phase', () => {
    const plan = riderAims(pose({ mode: 'skate', push: 0.3 }), 0, 'queue_idle');
    expect(plan.aims).toEqual([{ clip: 'skate', weight: 1 }]);
    expect(plan.scrubClip).toBe('skate');
    expect(plan.scrubT).toBeCloseTo(0.3);
    expect(plan.blend).toBe(9);
  });

  it('a fall scrubs its own clock: forward, sat down, slammed back', () => {
    const toe = riderAims(pose({ mode: 'fall', fallT: 0.35, fallLie: 2, fallToe: true }), 0, '');
    expect(toe.aims).toEqual([{ clip: 'fall_toe', weight: 1 }]);
    expect(toe.scrubT).toBeCloseTo(0.5);
    expect(toe.blend).toBe(16);

    const sat = riderAims(pose({ mode: 'fall', fallT: 0, fallLie: 1, fallSit: true }), 0, '');
    expect(sat.aims).toEqual([{ clip: 'fall_sit', weight: 1 }]);

    const back = riderAims(pose({ mode: 'fall', fallT: 0, fallLie: 1 }), 0, '');
    expect(back.aims).toEqual([{ clip: 'fall', weight: 1 }]);
  });

  it('getting up switches to the recover half of the fall, more gently', () => {
    const plan = riderAims(pose({ mode: 'fall', fallT: 0.7 + 2 + 0.6, fallLie: 2 }), 0, '');
    expect(plan.aims).toEqual([{ clip: 'recover', weight: 1 }]);
    expect(plan.scrubT).toBeCloseTo(0.5);
    expect(plan.blend).toBe(7);
  });

  it('air is the grab when there is one, plain air otherwise', () => {
    expect(riderAims(pose({ mode: 'air', grab: true }), 0, '').aims).toEqual([
      { clip: 'grab', weight: 1 },
    ]);
    expect(riderAims(pose({ mode: 'air' }), 0, '').aims).toEqual([{ clip: 'air', weight: 1 }]);
    expect(riderAims(pose({ mode: 'air' }), 0, '').blend).toBe(11);
  });

  it('riding fast and straight is all ride', () => {
    expect(weights(pose({ mode: 'ride', speed: 8 }))).toEqual({
      ride: 1,
      carve_toe: 0,
      brake: 0,
      queue_idle: 0,
    });
  });

  it('a left turn is on the heel edge, a right one on the toes', () => {
    expect(weights(pose({ mode: 'ride' }), 0.5)).toMatchObject({ carve_heel: 0.5, ride: 0.5 });
    expect(weights(pose({ mode: 'ride' }), -0.5)).toMatchObject({ carve_toe: 0.5, ride: 0.5 });
  });

  it('braking scrubs the ride, carving scrubs the brake', () => {
    expect(weights(pose({ mode: 'ride', brake: 0.6 }))).toMatchObject({ ride: 0.4, brake: 0.6 });
    const carved = weights(pose({ mode: 'ride', brake: 0.9 }), 1);
    expect(carved.brake).toBeCloseTo(0);
    expect(carved.carve_heel).toBeCloseTo(1);
  });

  it('coasting slow on the flat, the rider stands up out of the crouch', () => {
    const slow = weights(pose({ mode: 'coast', speed: 3.5 }));
    expect(slow.queue_idle).toBeCloseTo(1);
    expect(slow.ride).toBeCloseTo(0);
    // Fast again and the crouch comes back.
    expect(weights(pose({ mode: 'coast', speed: 9 })).queue_idle).toBeCloseTo(0);
  });

  it('without queue_idle in the export the rider stands tall in ride itself', () => {
    const plan = riderAims(pose({ mode: 'ride', speed: 8 }), 0, 'ride');
    expect(plan.aims[3]).toEqual({ clip: 'ride', weight: 1 });
  });
});

describe('playerShare', () => {
  const boarding = (progress: number) => ({
    id: 'lift-a',
    status: 'boarding' as const,
    chair: 3,
    progress,
  });
  const atLoad = { chair: 3 };

  it('nobody boarding: nothing shared, nobody invited', () => {
    expect(playerShare(null, 'lift-a', atLoad)).toEqual({ share: false, invite: false });
  });

  it('a lift further along the ridge is none of this lane’s business', () => {
    const other = { ...boarding(0.9), id: 'lift-b' };
    expect(playerShare(other, 'lift-a', atLoad)).toEqual({ share: false, invite: false });
  });

  it('late in the boarding hold, the chair about to leave is shared', () => {
    expect(playerShare(boarding(0.85), 'lift-a', atLoad)).toEqual({
      share: true,
      invite: false,
    });
    // Not yet: the hold has just started.
    expect(playerShare(boarding(0.7), 'lift-a', atLoad).share).toBe(false);
  });

  it('just started boarding: the front of the line is invited along', () => {
    expect(playerShare(boarding(0.3), 'lift-a', atLoad)).toEqual({
      share: false,
      invite: true,
    });
    // Halfway through, it is too late to invite anyone.
    expect(playerShare(boarding(0.6), 'lift-a', atLoad)).toEqual({
      share: false,
      invite: false,
    });
  });

  it('already riding: sharing is a matter of whose chair is at the load', () => {
    const riding = { id: 'lift-a', status: 'riding' as const, chair: 3, progress: 0.5 };
    expect(playerShare(riding, 'lift-a', atLoad).share).toBe(true);
    expect(playerShare(riding, 'lift-a', { chair: 4 }).share).toBe(false);
    // Lift out of range: the chair is only assumed, never shared.
    expect(playerShare(riding, 'lift-a', { chair: null }).share).toBe(false);
  });

  it('sharing needs a chair at the loading point; inviting does not', () => {
    expect(playerShare(boarding(0.3), 'lift-a', null)).toEqual({
      share: false,
      invite: true,
    });
  });
});
