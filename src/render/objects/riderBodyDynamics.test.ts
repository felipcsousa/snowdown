import { describe, expect, it } from 'vitest';
import { RiderBodyDynamics, type BodyDynamicsInput, type BodyLayer } from './riderBodyDynamics';

const DT = 1 / 60;

const cruise: BodyDynamicsInput = {
  active: true,
  grounded: true,
  grabbing: false,
  speedMs: 12,
  edgeDeg: 0,
  edgePressure: 0.3,
  skid: 0,
  roughness: 0,
  vy: 0,
  heightAboveGround: 0,
  airtimeSec: 0,
  spinRad: 0,
  steer: 0,
  weightFore: 0,
  brake: 0,
  tuck: 0,
  bankRad: 0,
  switchBlend: 0,
};

/** Runs `sec` seconds of the same input; returns every frame's layer. */
function run(body: RiderBodyDynamics, s: Partial<BodyDynamicsInput>, sec: number): BodyLayer[] {
  const out: BodyLayer[] = [];
  for (let i = 0; i < Math.round(sec / DT); i++) out.push(body.update({ ...cruise, ...s }, DT));
  return out;
}

const settled = (s: Partial<BodyDynamicsInput>): BodyLayer =>
  run(new RiderBodyDynamics(), s, 4).at(-1)!;

/** Airborne for `airSec`, touching down at `impactVy`, then `afterSec` grounded. */
function landing(impactVy: number, airSec = 0.8, afterSec = 1.5) {
  const body = new RiderBodyDynamics();
  run(body, {}, 2);
  run(body, { grounded: false, vy: impactVy, airtimeSec: 0.5, heightAboveGround: 3 }, airSec);
  const touch = body.update({ ...cruise }, DT);
  const landed = body.events.landed;
  const after = [touch, ...run(body, {}, afterSec)];
  return { landed, after };
}

describe('RiderBodyDynamics', () => {
  it('reset reproduces a fresh rider, including history, events and style phase', () => {
    const body = new RiderBodyDynamics(3);
    run(body, { edgeDeg: 35, speedMs: 24 }, 1);
    run(body, { grounded: false, vy: -10, spinRad: 2, airtimeSec: 0.5 }, 0.8);
    body.reset();
    expect(body.events).toEqual({ landed: 0, popped: false, edgeChange: false });
    const fresh = new RiderBodyDynamics(3);
    for (let i = 0; i < 20; i++) {
      expect(body.update(cruise, DT)).toEqual(fresh.update(cruise, DT));
    }
  });

  it('resuming riding does not treat inactive motion as a pop or landing', () => {
    const body = new RiderBodyDynamics();
    run(body, { active: false, grounded: false, vy: -12 }, 1);
    body.update(cruise, DT);
    expect(body.events.landed).toBe(0);
    run(body, { active: false }, 1);
    body.update({ ...cruise, grounded: false, vy: 5, airtimeSec: 0.4 }, DT);
    expect(body.events.popped).toBe(false);
  });

  it('heel and toe carves produce clearly different bodies', () => {
    const toe = settled({ edgeDeg: 35, edgePressure: 1, speedMs: 14 });
    const heel = settled({ edgeDeg: -35, edgePressure: 1, speedMs: 14 });
    // heel: sits back behind the heel edge and folds the chest over the toes;
    // toe: hips driven over the toes, chest tall
    expect(heel.hipToeM).toBeLessThan(-0.03);
    expect(toe.hipToeM).toBeGreaterThan(0.03);
    expect(heel.fold - toe.fold).toBeGreaterThan(0.3);
  });

  it('speed lowers and folds the stance', () => {
    const slow = settled({ speedMs: 3 });
    const fast = settled({ speedMs: 24 });
    expect(fast.compressM - slow.compressM).toBeGreaterThan(0.04);
    expect(fast.fold).toBeGreaterThan(slow.fold + 0.1);
  });

  it('a heavy landing sinks deeper, reverberates, and throws the arms up', () => {
    const soft = landing(-3);
    const heavy = landing(-11);
    const peak = (l: BodyLayer[], k: keyof BodyLayer): number =>
      Math.max(...l.map((x) => x[k] as number));
    expect(heavy.landed).toBeGreaterThan(0.9);
    expect(soft.landed).toBeLessThan(0.3);
    expect(peak(heavy.after, 'compressM')).toBeGreaterThan(peak(soft.after, 'compressM') + 0.05);
    expect(peak(heavy.after, 'armFront')).toBeGreaterThan(peak(soft.after, 'armFront') + 0.2);
    expect(peak(heavy.after, 'headNod')).toBeGreaterThan(0.2);
    // underdamped: the compression overshoots back past its settled value
    const settle = heavy.after.at(-1)!.compressM;
    const peakIdx = heavy.after.findIndex((x) => x.compressM === peak(heavy.after, 'compressM'));
    const rebound = Math.min(...heavy.after.slice(peakIdx).map((x) => x.compressM));
    expect(rebound).toBeLessThan(settle - 0.005);
    // …and the board whips
    expect(peak(heavy.after, 'boardFlexM')).toBeGreaterThan(0.03);
  });

  it('the pop extends the legs, then they tuck up and reach for the landing', () => {
    const body = new RiderBodyDynamics();
    run(body, {}, 2);
    const pop = body.update(
      { ...cruise, grounded: false, vy: 5, airtimeSec: 0.02, heightAboveGround: 0.1 },
      DT,
    );
    expect(body.events.popped).toBe(true);
    const ext = run(
      body,
      { grounded: false, vy: 4, airtimeSec: 0.1, heightAboveGround: 0.5 },
      0.08,
    );
    expect(Math.min(pop.compressM, ...ext.map((x) => x.compressM))).toBeLessThan(0.02);
    const high = run(
      body,
      { grounded: false, vy: 0, airtimeSec: 0.5, heightAboveGround: 3 },
      0.6,
    ).at(-1)!;
    expect(high.compressM).toBeGreaterThan(0.06);
    const spot = run(
      body,
      { grounded: false, vy: -6, airtimeSec: 1, heightAboveGround: 0.3 },
      0.5,
    ).at(-1)!;
    expect(spot.compressM).toBeLessThan(0);
  });

  it('switch is a posture, not a mirror: head over the shoulder, shoulders open, taller', () => {
    const fwd = settled({});
    const sw = settled({ switchBlend: 1 });
    expect(fwd.headYaw - sw.headYaw).toBeGreaterThan(0.8);
    expect(sw.twist).toBeLessThan(fwd.twist - 0.25);
    expect(sw.compressM).toBeLessThan(fwd.compressM);
    expect(sw.armFront).toBeGreaterThan(fwd.armFront);
  });

  it('the shoulders lead a spin and the arms trail it, then overshoot', () => {
    const body = new RiderBodyDynamics();
    run(body, {}, 1);
    const spin: BodyLayer[] = [];
    for (let i = 0; i < 30; i++) {
      spin.push(
        body.update(
          { ...cruise, grounded: false, airtimeSec: 0.3, heightAboveGround: 3, spinRad: i * 0.12 },
          DT,
        ),
      );
    }
    const mid = spin.at(-1)!;
    expect(mid.twist).toBeGreaterThan(0.2);
    expect(mid.armSwing).toBeLessThan(-0.15);
    // spin stops: the lagging arms swing through
    const after = run(
      body,
      { grounded: false, airtimeSec: 0.9, heightAboveGround: 3, spinRad: 29 * 0.12 },
      1,
    );
    expect(Math.max(...after.map((x) => x.armSwing))).toBeGreaterThan(0);
  });

  it('shoulders anticipate the turn before the edge rolls over', () => {
    const toeTurn = settled({ steer: 1 });
    const heelTurn = settled({ steer: -1 });
    expect(Math.sign(toeTurn.twist)).toBe(-Math.sign(heelTurn.twist));
    expect(Math.abs(toeTurn.twist)).toBeGreaterThan(0.15);
  });

  it('terrain pushes are soaked by the legs', () => {
    const body = new RiderBodyDynamics();
    const before = run(body, {}, 2).at(-1)!;
    body.update({ ...cruise, vy: 1.5 }, DT); // the ground kicks up
    const soaked = Math.max(...run(body, { vy: 1.5 }, 0.2).map((x) => x.compressM));
    expect(soaked).toBeGreaterThan(before.compressM + 0.02);
  });

  it('fades out when not riding (seat / on foot / fall) and grabs own the arms', () => {
    const off = run(new RiderBodyDynamics(), { active: false }, 2).at(-1)!;
    expect(off.weight).toBeLessThan(0.01);
    const grab = settled({
      grounded: false,
      airtimeSec: 0.5,
      heightAboveGround: 3,
      grabbing: true,
    });
    expect(grab.armFront).toBeCloseTo(0, 9);
    expect(grab.armSwing).toBeCloseTo(0, 9);
  });

  it('is deterministic for the same seed and input stream', () => {
    const a = run(new RiderBodyDynamics(3), { roughness: 0.6, speedMs: 18 }, 1).at(-1)!;
    const b = run(new RiderBodyDynamics(3), { roughness: 0.6, speedMs: 18 }, 1).at(-1)!;
    expect(a).toEqual(b);
  });
});

describe('RiderBodyDynamics — P20 reactions', () => {
  it('loading the pop sinks the knees and folds the chest before the release', () => {
    const idle = settled({});
    const loaded = settled({ popCharge: 1 });
    expect(loaded.compressM).toBeGreaterThan(idle.compressM + 0.1);
    expect(loaded.fold).toBeGreaterThan(idle.fold + 0.08);
  });

  it('a sketchy landing throws the hips and shoulders around; a stomped one stays composed', () => {
    const land = (grade: 'sketchy' | 'stomped') => {
      const body = new RiderBodyDynamics();
      run(body, {}, 2);
      run(body, { grounded: false, vy: -7, airtimeSec: 0.6, heightAboveGround: 3 }, 0.8);
      return run(body, { landingGrade: grade }, 1.2);
    };
    const peak = (l: BodyLayer[], k: keyof BodyLayer) =>
      Math.max(...l.map((x) => Math.abs(x[k] as number)));
    const sketchy = land('sketchy');
    const stomped = land('stomped');
    expect(peak(sketchy, 'twist')).toBeGreaterThan(peak(stomped, 'twist') * 3);
    expect(peak(sketchy, 'hipToeM')).toBeGreaterThan(peak(stomped, 'hipToeM') + 0.02);
    expect(peak(sketchy, 'armFront')).toBeGreaterThan(peak(stomped, 'armFront') + 0.3);
  });

  it('on a jib the arms go out and the hips chase the balance', () => {
    const flat = settled({ onJib: true, jibBalance: 0 });
    const tipping = settled({ onJib: true, jibBalance: 0.9 });
    const riding = settled({});
    expect(flat.armFront).toBeGreaterThan(riding.armFront + 0.25);
    expect(tipping.armFront).toBeGreaterThan(flat.armFront + 0.3);
    expect(tipping.hipToeM).toBeGreaterThan(flat.hipToeM + 0.03);
  });
});
