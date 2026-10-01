import { describe, expect, it } from 'vitest';
import { CrowdTrack, smoothPath } from './crowdTrack';
import { LiftDepartures } from './pinepeakLiftDepartures';
import {
  LiftTraffic,
  QUEUE_GAP_M,
  fallStage,
  type TrafficEnv,
  type TrafficLayout,
} from './pinepeakLiftTraffic';

/** A straight 300 m piste into a 40 m run-in, then a 30 m maze heading +X. */
function layout(population = 12, boardChance = 1): TrafficLayout {
  return {
    liftId: 'test',
    routes: [
      {
        track: new CrowdTrack([
          { x: 0, z: 400 },
          { x: 0, z: 0 },
        ]),
        rideEnd: 300,
        weaveM: 8,
        weight: 1,
      },
    ],
    maze: new CrowdTrack([
      { x: 0, z: 0 },
      { x: 30, z: 0 },
    ]),
    load: { x: 32, z: 1.6 },
    loadAhead: { x: 0, z: 1 },
    across: { x: 1, z: 0 },
    population,
    boardChance,
  };
}

const DT = 1 / 60;
// The top of the piste is out of sight: riders drop in there, never mid-piste.
const open: TrafficEnv = {
  chairAtLoad: false,
  hold: false,
  canSpawn: (_route, s) => s === 0,
};

/** Runs `seconds` with a chair crossing the loading point every `chairSec`. */
function run(
  traffic: LiftTraffic,
  seconds: number,
  chairSec = 5,
  env: Partial<TrafficEnv> = {},
  each?: () => void,
): number {
  let boarded = 0;
  let sinceChair = 0;
  for (let t = 0; t < seconds; t += DT) {
    sinceChair += DT;
    const chairAtLoad = sinceChair >= chairSec;
    if (chairAtLoad) sinceChair = 0;
    boarded += traffic.step(DT, { ...open, ...env, chairAtLoad }).length;
    each?.();
  }
  return boarded;
}

describe('crowdTrack', () => {
  it('samples position and heading by distance, clamped to the ends', () => {
    const track = new CrowdTrack([
      { x: 0, z: 0 },
      { x: 10, z: 0 },
      { x: 10, z: 0 },
      { x: 10, z: 5 },
    ]);
    expect(track.length).toBeCloseTo(15);
    const s = { x: 0, z: 0, tx: 0, tz: 0 };
    expect(track.sample(4, s)).toMatchObject({ x: 4, z: 0, tx: 1, tz: 0 });
    expect(track.sample(12, s)).toMatchObject({ x: 10, z: 2, tx: 0, tz: 1 });
    expect(track.sample(99, s)).toMatchObject({ x: 10, z: 5 });
    expect(track.sample(-3, s)).toMatchObject({ x: 0, z: 0 });
  });

  it('smooths waypoints without moving the ends', () => {
    const path = smoothPath(
      [
        { x: 0, z: 0 },
        { x: 20, z: 0 },
        { x: 20, z: 20 },
      ],
      2,
    );
    expect(path[0]).toEqual({ x: 0, z: 0 });
    expect(path[path.length - 1]).toEqual({ x: 20, z: 20 });
    // No step turns more than a few degrees: the corner became a curve.
    for (let i = 2; i < path.length; i++) {
      const a = Math.atan2(path[i - 1]!.z - path[i - 2]!.z, path[i - 1]!.x - path[i - 2]!.x);
      const b = Math.atan2(path[i]!.z - path[i - 1]!.z, path[i]!.x - path[i - 1]!.x);
      expect(Math.abs(b - a)).toBeLessThan(0.5);
    }
  });
});

describe('LiftTraffic', () => {
  it('starts with a queue at the gate and riders on the way', () => {
    const traffic = new LiftTraffic(layout(), 7);
    const queue = traffic.queue();
    expect(queue.length).toBeGreaterThanOrEqual(5);
    expect(queue[0]!.toGo).toBe(0);
    // The front of the line stands at the end of the maze.
    expect(queue[0]!.x).toBeCloseTo(30);
    expect(traffic.riders.some((r) => r.phase === 'approach')).toBe(true);
  });

  it('starts with riders already setting off from the top of the piste', () => {
    const traffic = new LiftTraffic(layout(14), 7);
    // The piste runs from z = 400 down: three within the first 300 m.
    const high = traffic.riders.filter((r) => r.phase === 'approach' && r.z > 100);
    expect(high.length).toBeGreaterThanOrEqual(3);
    expect(high.every((r) => r.speed > 3)).toBe(true);
  });

  it('with the top being watched, riders join further down, out of sight', () => {
    const traffic = new LiftTraffic(layout(12), 9);
    const joined: number[] = [];
    run(traffic, 300, 5, {
      canSpawn: (_route, s) => {
        if (s === 0) return false;
        joined.push(s);
        return true;
      },
    });
    expect(joined.length).toBeGreaterThan(3);
    // Never right at the top, never on the run-in.
    expect(Math.min(...joined)).toBeGreaterThanOrEqual(60);
    expect(Math.max(...joined)).toBeLessThanOrEqual(300 * 0.75);
    expect(traffic.riders.some((r) => r.phase === 'approach')).toBe(true);
  });

  it('keeps the line single file: nobody rides into the board ahead', () => {
    const traffic = new LiftTraffic(layout(14), 3);
    let tightest = Infinity;
    run(traffic, 240, 5, {}, () => {
      const line = traffic.queue();
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1]!;
        const b = line[i]!;
        // A pair shares the wait line, side by side.
        if (b.partner === a.id || a.partner === b.id) continue;
        tightest = Math.min(tightest, b.toGo - a.toGo);
      }
    });
    expect(tightest).toBeGreaterThan(QUEUE_GAP_M - 0.05);
  });

  it('comes off the piste one behind the other: nobody stacks up at the gate', () => {
    const traffic = new LiftTraffic(layout(30), 13);
    let tightest = Infinity;
    run(traffic, 400, 5, {}, () => {
      // The last metres before the maze, where everyone skates at one speed.
      const line = traffic.riders
        .filter((r) => r.phase === 'approach' && r.z < 25 && r.mode !== 'fall')
        .sort((a, b) => a.toGo - b.toGo);
      for (let i = 1; i < line.length; i++)
        tightest = Math.min(tightest, line[i]!.toGo - line[i - 1]!.toGo);
    });
    expect(tightest).toBeGreaterThan(1.5);
  });

  it('boards the chairs one or two at a time and never loses a rider', () => {
    const traffic = new LiftTraffic(layout(12), 11);
    let most = 0;
    let total = 0;
    let sinceChair = 0;
    for (let t = 0; t < 300; t += DT) {
      sinceChair += DT;
      const chairAtLoad = sinceChair >= 5;
      if (chairAtLoad) sinceChair = 0;
      const boarded = traffic.step(DT, { ...open, chairAtLoad });
      most = Math.max(most, boarded.length);
      total += boarded.length;
      // A pair sits on opposite ends of the chair.
      if (boarded.length === 2) expect(boarded[0]!.side).toBe(-boarded[1]!.side);
    }
    expect(total).toBeGreaterThan(20);
    expect(most).toBeLessThanOrEqual(2);
    expect(most).toBe(2);
    expect(traffic.riders).toHaveLength(12);
    // Still a living base after five minutes: people queueing and arriving.
    expect(traffic.queue().length).toBeGreaterThan(0);
    expect(traffic.riders.some((r) => r.phase === 'approach')).toBe(true);
  });

  it('moves the line up when the front boards', () => {
    const traffic = new LiftTraffic(layout(10), 5);
    run(traffic, 30, 1000);
    const before = traffic.queue().map((r) => ({ id: r.id, toGo: r.toGo }));
    expect(before.length).toBeGreaterThanOrEqual(4);
    run(traffic, 14, 5);
    const third = traffic.riders[before[3]!.id]!;
    expect(third.phase === 'maze' ? third.toGo : -1).toBeLessThan(before[3]!.toGo - 1);
  });

  it('steps out of the pen onto the loading line before sitting down', () => {
    const traffic = new LiftTraffic(layout(10), 5);
    let reached = false;
    run(traffic, 60, 5, {}, () => {
      for (const r of traffic.riders) {
        if (r.phase !== 'load') continue;
        // Between the wait spot (30, 0) and the loading point (32, 1.6).
        expect(r.x).toBeGreaterThan(29.4);
        expect(r.x).toBeLessThan(32.6);
        if (Math.abs(r.z - 1.6) < 0.05 && r.speed === 0) {
          reached = true;
          // Lined up with the lane, ready for the chair.
          expect(r.dirZ).toBeCloseTo(1);
        }
      }
    });
    expect(reached).toBe(true);
  });

  it('holds everyone back while the player is at the gate', () => {
    const traffic = new LiftTraffic(layout(10), 5);
    expect(run(traffic, 60, 5, { hold: true })).toBe(0);
    expect(traffic.riders.every((r) => r.phase !== 'load')).toBe(true);
    expect(run(traffic, 60, 5)).toBeGreaterThan(0);
  });

  it('sends one rider up with the player and keeps the rest of the line waiting', () => {
    const traffic = new LiftTraffic(layout(10), 5);
    // A queue builds up behind the player standing at the gate.
    run(traffic, 60, 5, { hold: true });
    expect(traffic.queue().length).toBeGreaterThan(1);
    // The player starts boarding: the front of the line steps up beside them…
    traffic.step(DT, { ...open, hold: true, invite: true });
    expect(traffic.riders.filter((r) => r.phase === 'load')).toHaveLength(1);
    // …and gets on the player's chair; nobody else does.
    const boarded = traffic.step(DT, { ...open, hold: true, share: true, chairAtLoad: true });
    expect(boarded).toHaveLength(1);
    expect(traffic.riders.some((r) => r.phase === 'load')).toBe(false);
    expect(traffic.step(DT, { ...open, hold: true, share: true, chairAtLoad: true })).toHaveLength(
      0,
    );
  });

  it('does not drop new riders in while the spawn is in view', () => {
    const traffic = new LiftTraffic(layout(10), 9);
    run(traffic, 400, 5, { canSpawn: () => false });
    // Everyone has come down, queued and left: nobody is on the piste.
    expect(traffic.riders.some((r) => r.phase === 'approach')).toBe(false);
    run(traffic, 30, 5);
    expect(traffic.riders.some((r) => r.phase === 'approach')).toBe(true);
  });

  it('carves on the piste, then coasts straight and skates the last metres', () => {
    const traffic = new LiftTraffic(layout(12), 21);
    let widest = 0;
    let turned = false;
    run(traffic, 200, 5, {}, () => {
      for (const r of traffic.riders) {
        if (r.phase !== 'approach') continue;
        const along = 400 - r.z;
        widest = Math.max(widest, Math.abs(r.x));
        if (along > 300) expect(Math.abs(r.x)).toBeLessThan(1e-6);
        if (r.mode === 'ride') {
          expect(along).toBeLessThan(300);
          expect(r.speed).toBeGreaterThan(3);
          if (Math.abs(r.carve) > 0.5) turned = true;
        }
        if (along > 381) expect(r.mode === 'skate' || r.mode === 'wait').toBe(true);
        expect(Math.hypot(r.dirX, r.dirZ)).toBeCloseTo(1);
      }
    });
    expect(widest).toBeGreaterThan(3);
    expect(widest).toBeLessThanOrEqual(8);
    expect(turned).toBe(true);
  });

  it('mixes riders of every level, and the level shows in how they ride', () => {
    const traffic = new LiftTraffic(layout(40), 8);
    const fastest = [0, 0, 0];
    const falls = [0, 0, 0];
    const tricks = [0, 0, 0];
    const down = new Set<number>();
    const up = new Set<number>();
    run(traffic, 900, 5, {}, () => {
      for (const r of traffic.riders) {
        if (r.phase !== 'approach') continue;
        if (r.mode === 'ride') fastest[r.skill] = Math.max(fastest[r.skill]!, r.speed);
        if (r.mode === 'fall' && !down.has(r.id)) falls[r.skill]!++;
        if (r.mode === 'air' && !up.has(r.id)) tricks[r.skill]!++;
        if (r.mode === 'fall') down.add(r.id);
        else down.delete(r.id);
        if (r.mode === 'air') {
          up.add(r.id);
          expect(r.airY).toBeGreaterThanOrEqual(0);
          expect(r.airY).toBeLessThan(1.3);
        } else up.delete(r.id);
      }
    });
    // Beginners are slow and fall; experts are fast and go for tricks.
    expect(fastest[0]).toBeGreaterThan(3);
    expect(fastest[0]).toBeLessThan(fastest[1]!);
    expect(fastest[1]).toBeLessThan(fastest[2]!);
    expect(falls[0]).toBeGreaterThan(falls[2]!);
    expect(falls[0]).toBeGreaterThan(3);
    expect(tricks[0]).toBe(0);
    expect(tricks[2]).toBeGreaterThan(3);
  });

  it('a fall runs down, up and shake before the rider carries on', () => {
    expect(fallStage(0.35, 2)).toEqual({ stage: 'fall', progress: 0.5 });
    const up = fallStage(0.7 + 2 + 0.6, 2);
    expect(fallStage(2, 2).stage).toBe('fall');
    expect(up.stage).toBe('recover');
    expect(up.progress).toBeCloseTo(0.5);
    expect(fallStage(0.7 + 2 + 1.2 + 0.6, 2).stage).toBe('shake');
    expect(fallStage(0.7 + 2 + 2.5, 2).stage).toBe('done');
  });

  it('steers round the player instead of riding through them', () => {
    // The player stands still on the centre line, half way down the piste.
    const player = { x: 0, z: 250 };
    const closest = (env: Parameters<typeof run>[3]): number => {
      const traffic = new LiftTraffic(layout(30), 17);
      let nearest = Infinity;
      run(traffic, 400, 5, env, () => {
        for (const r of traffic.riders) {
          if (r.phase !== 'approach' || r.mode === 'fall') continue;
          nearest = Math.min(nearest, Math.hypot(r.x - player.x, r.z - player.z));
        }
      });
      return nearest;
    };
    // Without the radar somebody rides straight over the spot…
    expect(closest({})).toBeLessThan(1.5);
    // …with it everyone leaves a berth.
    expect(closest({ player })).toBeGreaterThan(2.5);
  });

  it('the dodge is a drift, not a jump', () => {
    const traffic = new LiftTraffic(layout(30), 17);
    const last = new Map<number, number>();
    let sharpest = 0;
    run(traffic, 300, 5, { player: { x: 0, z: 250 } }, () => {
      for (const r of traffic.riders) {
        if (r.phase !== 'approach') {
          last.delete(r.id);
          continue;
        }
        const before = last.get(r.id);
        if (before !== undefined) sharpest = Math.max(sharpest, Math.abs(r.dodge - before) / DT);
        last.set(r.id, r.dodge);
      }
    });
    // It happens, and never faster than a rider can shift their line.
    expect(sharpest).toBeGreaterThan(1);
    expect(sharpest).toBeLessThan(4.6);
  });

  it('takes over a rider who joins the piste from a top station', () => {
    const traffic = new LiftTraffic(layout(6), 2);
    run(traffic, 5, 1000, { canSpawn: () => false });
    const before = traffic.riders.filter((r) => r.phase === 'approach').length;
    const joined = traffic.adopt(0, 100);
    expect(joined).not.toBeNull();
    expect(joined!.phase).toBe('approach');
    expect(joined!.z).toBeCloseTo(300);
    expect(traffic.riders.filter((r) => r.phase === 'approach').length).toBe(before + 1);
  });

  it('is deterministic for a seed', () => {
    const a = new LiftTraffic(layout(), 42);
    const b = new LiftTraffic(layout(), 42);
    run(a, 60);
    run(b, 60);
    expect(a.riders.map((r) => [r.phase, r.toGo, r.x, r.z])).toEqual(
      b.riders.map((r) => [r.phase, r.toGo, r.x, r.z]),
    );
  });
});

describe('LiftDepartures', () => {
  const top = () =>
    new LiftDepartures(
      {
        liftId: 'test',
        chute: new CrowdTrack([
          { x: 0, z: 0 },
          { x: 20, z: 0 },
        ]),
        spread: { x: 0, z: 1 },
        ways: [
          {
            track: new CrowdTrack([
              { x: 20, z: 0 },
              { x: 120, z: 0 },
            ]),
            weight: 1,
          },
        ],
        capacity: 2,
      },
      4,
    );

  it('off the chair, out of the chute, strap in, ride away', () => {
    const sim = top();
    const rider = sim.release(3, 1)!;
    expect(rider.tag).toBe(3);
    expect(rider.x).toBeCloseTo(0);
    const seen: string[] = [];
    let handed = false;
    for (let t = 0; t < 60 && !handed; t += DT) {
      handed = sim.step(DT, { unseen: () => false }).includes(rider);
      if (seen[seen.length - 1] !== rider.phase) seen.push(rider.phase);
    }
    expect(seen).toEqual(['chute', 'strap', 'leave', 'park']);
    expect(rider.x).toBeCloseTo(120);
  });

  it('waits at the end of the way until nobody is looking, then goes', () => {
    const sim = top();
    const rider = sim.release(0, 0)!;
    for (let t = 0; t < 60; t += DT) sim.step(DT, { unseen: () => false });
    expect(rider.phase).toBe('park');
    sim.step(DT, { unseen: () => true });
    expect(rider.phase).toBe('idle');
  });

  it('can start with riders already strapping in at the top', () => {
    const sim = top();
    sim.seed(2);
    expect(sim.riders.every((r) => r.phase === 'strap')).toBe(true);
    // At the end of the chute, each on their own spot.
    expect(sim.riders[0]!.x).toBeGreaterThan(16);
    expect(sim.riders[0]!.z).not.toBeCloseTo(sim.riders[1]!.z, 1);
  });

  it('shows no more riders than the station has room for', () => {
    const sim = top();
    expect(sim.release(0, 0)).not.toBeNull();
    expect(sim.release(0, 0)).not.toBeNull();
    expect(sim.release(0, 0)).toBeNull();
  });
});
