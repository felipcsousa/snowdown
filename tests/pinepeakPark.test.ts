import { describe, expect, it } from 'vitest';
import { RapierPhysicsAdapter } from '../src/physics/RapierPhysicsAdapter';
import { Simulation } from '../src/simulation/Simulation';
import { ASSIST_BY_MODE } from '../src/simulation/controls/ControlTypes';
import { createInputSnapshot } from '../src/simulation/state/InputSnapshot';
import { FIXED_DT, GRAVITY } from '../src/simulation/config';
import { createPinePeakWorld } from '../src/app/pinepeakBundle';
import { kickerStation } from '../src/simulation/mountain/parkGeometry';
import type { KickerDefinition } from '../src/simulation/mountain/MountainDefinition';
import type { TrickLanding } from '../src/simulation/systems/TrickSystem';
import { world } from './helpers/pinepeakAutopilot';
import { jumpTailM } from '../src/simulation/mountain/pinepeak/pinepeakFeatures';

/**
 * P20 on the real Rapier world: a rider dropped onto a jump's approach at
 * its design speed, steering down the jump's axis, loads the pop and
 * releases it on the lip. The jump must launch, fly and land on the board —
 * the approach/ramp/deck/knuckle/landing solid is rideable end to end.
 */

const DESIGN_MS = { S: 11, M: 13, L: 15 } as const;

export async function hitJump(
  k: KickerDefinition,
  opts: { speedMs?: number; release?: 'lip' | 'early' | 'none' } = {},
): Promise<{
  landing: TrickLanding | undefined;
  falls: number;
  lipSpeed: number;
  launchVy: number;
}> {
  const { mountain, obstacles, rideable } = world();
  const physics = new RapierPhysicsAdapter(GRAVITY);
  await physics.init();
  try {
    const run = 24;
    const sx = k.origin.x - k.dirX * run;
    const sz = k.origin.z - k.dirZ * run;
    const sy = mountain.terrain.heightAt(sx, sz) + 1.2;
    // Start moving ALONG the slope (a horizontal launch would leave the snow).
    const fall =
      mountain.terrain.heightAt(sx + k.dirX, sz + k.dirZ) - mountain.terrain.heightAt(sx, sz);
    const setup = createPinePeakWorld(mountain, obstacles, rideable);
    const speed = opts.speedMs ?? DESIGN_MS[k.size];
    const sim = new Simulation({
      physics,
      worldSetup: (p) => {
        const arena = setup(p);
        p.setTranslation(arena.player, { x: sx, y: sy, z: sz });
        p.setLinvel(arena.player, { x: k.dirX * speed, y: fall * speed, z: k.dirZ * speed });
        return { ...arena, spawn: { x: sx, y: sy, z: sz } };
      },
      mountain: mountain.definition,
      seed: 3,
      controlMode: 'simple',
      assist: ASSIST_BY_MODE.simple,
    });
    const player = sim.state.player as { yaw: number };
    player.yaw = Math.atan2(k.dirX, -k.dirZ);
    const landings: TrickLanding[] = [];
    let falls = 0;
    let last = 'RIDING';
    let held = false;
    let released = false;
    let lipSpeed = 0;
    let launchVy = 0;
    let wasGrounded = true;
    for (let tick = 0; tick < 7 / FIXED_DT; tick++) {
      const p = sim.state.player;
      const st = kickerStation(k, p.position.x, p.position.z);
      const input = createInputSnapshot(tick);
      // Hold the line: steer the board back onto the jump's axis.
      const desired = Math.atan2(k.dirX, -k.dirZ);
      let err = desired - p.yaw - st.across * 0.04;
      while (err > Math.PI) err -= Math.PI * 2;
      while (err < -Math.PI) err += Math.PI * 2;
      input.moveRight = p.grounded ? Math.max(-1, Math.min(1, err * 2)) : 0;
      // Keep the approach speed honest (a real rider checks speed).
      const v = Math.hypot(p.velocity.x, p.velocity.z);
      if (p.grounded && st.along < k.length - 3 && v > speed + 0.5) {
        input.brake = Math.min(0.6, (v - speed) / 3);
      }
      const releaseAt = opts.release === 'early' ? -6 : k.length - 1.2;
      if (opts.release !== 'none' && !released && st.along > releaseAt - 12) {
        input.jump = true;
        input.jumpPressed = !held;
        held = true;
        if (st.along >= releaseAt) {
          input.jump = false;
          input.jumpPressed = false;
          released = true;
        }
      }
      sim.applyInput(input);
      sim.step();
      {
        const q = sim.state.player;
        const s3 = kickerStation(k, q.position.x, q.position.z);
        if (wasGrounded && !q.grounded && lipSpeed === 0 && s3.along > k.length - 3) {
          lipSpeed = Math.hypot(q.velocity.x, q.velocity.z);
          launchVy = q.velocity.y;
        }
        wasGrounded = q.grounded;
      }
      if (process.env.PARK_DEBUG && tick % 12 === 0) {
        const q = sim.state.player;
        const s2 = kickerStation(k, q.position.x, q.position.z);
        process.stderr.write(
          `  ${k.id} t=${(tick * FIXED_DT).toFixed(2)} along=${s2.along.toFixed(1)} across=${s2.across.toFixed(1)} v=${Math.hypot(q.velocity.x, q.velocity.z).toFixed(1)} vy=${q.velocity.y.toFixed(1)} g=${q.grounded ? 1 : 0} cond=${q.condition} edge=${q.board.edgeAngleDeg.toFixed(0)} slip=${q.board.slipAngleDeg.toFixed(0)} yaw=${((q.yaw * 180) / Math.PI).toFixed(0)}\n`,
        );
      }
      landings.push(...sim.trickLandings.splice(0));
      // Only the jump itself counts: past the landing this controller keeps
      // riding the jump's axis while the piste bends away (into the trees).
      const onFeature = st.along < k.length + jumpTailM(k) + 8;
      if (onFeature && sim.state.player.condition === 'FALLEN' && last !== 'FALLEN') {
        falls++;
        if (process.env.PARK_DEBUG) {
          const q = sim.state.player;
          const st2 = kickerStation(k, q.position.x, q.position.z);
          process.stderr.write(
            `FALL ${k.id} t=${(tick * FIXED_DT).toFixed(2)} along=${st2.along.toFixed(1)} across=${st2.across.toFixed(1)} v=${Math.hypot(q.velocity.x, q.velocity.z).toFixed(1)} grounded=${q.grounded} landings=${landings.map((l) => l.grade + '@' + l.landingZone).join(',')}\n`,
          );
        }
      }
      last = sim.state.player.condition;
    }
    return { landing: landings.find((l) => l.featureId === k.id), falls, lipSpeed, launchVy };
  } finally {
    physics.dispose();
  }
}

describe('PinePeak park — jumps are ridden, timed and landed', () => {
  const { mountain } = world();
  const bySize = (size: 'S' | 'M' | 'L') =>
    mountain.definition.kickers!.find((k) => k.size === size)!;
  const ORDER = { knuckle: 0, sweet: 1, long: 2, none: -1 } as const;

  for (const size of ['S', 'M', 'L'] as const) {
    it(
      `${size}: short → sweet → long with speed, the sweet spot is reachable, prepared landings stay up`,
      { timeout: 120_000 },
      async () => {
        const k = bySize(size);
        const design = DESIGN_MS[size];
        const runs: Array<{ v: number; landing: TrickLanding; falls: number }> = [];
        for (let v = design - 2; v <= design + 3; v += 1) {
          const r = await hitJump(k, { speedMs: v });
          expect(r.landing, `${k.id} @${v}`).toBeDefined();
          runs.push({ v, landing: r.landing!, falls: r.falls });
        }
        // A prepared (square, no grab) landing never goes down on the jump.
        for (const r of runs) {
          expect(r.falls, `${k.id} @${r.v}`).toBe(0);
          expect(r.landing.clean).toBe(true);
          expect(r.landing.lipPop).toBe(true);
        }
        // Faster flies further; zones follow in order.
        const zones = runs.map((r) => ORDER[r.landing.landingZone]);
        for (let i = 1; i < zones.length; i++)
          expect(zones[i]!).toBeGreaterThanOrEqual(zones[i - 1]!);
        for (let i = 1; i < runs.length; i++) {
          expect(runs[i]!.landing.distanceM).toBeGreaterThan(runs[i - 1]!.landing.distanceM - 0.5);
        }
        expect(
          runs.some((r) => r.landing.landingZone === 'sweet'),
          k.id,
        ).toBe(true);
        // Coming up short or going long costs the landing.
        const sweet = runs.filter((r) => r.landing.landingZone === 'sweet');
        const off = runs.filter((r) => r.landing.landingZone !== 'sweet');
        const best = (list: typeof runs) => Math.max(...list.map((r) => r.landing.quality));
        if (off.length > 0) expect(best(sweet)).toBeGreaterThan(best(off));
      },
    );
  }

  it(
    'popping early (off the flat before the ramp) wastes the lip',
    { timeout: 60_000 },
    async () => {
      const k = bySize('M');
      const timed = await hitJump(k);
      const early = await hitJump(k, { release: 'early' });
      expect(timed.landing!.lipPop).toBe(true);
      expect(early.landing?.lipPop ?? false).toBe(false);
    },
  );
});
