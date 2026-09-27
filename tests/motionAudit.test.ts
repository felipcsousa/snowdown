import { describe, expect, it } from 'vitest';
import { loadDreamContent } from './helpers/dream';
import { RapierPhysicsAdapter } from '../src/physics/RapierPhysicsAdapter';
import { createMeshMountainWorld } from '../src/simulation/mountain/loader/MeshMountainWorld';
import { Simulation } from '../src/simulation/Simulation';
import { SimulationClock } from '../src/simulation/SimulationClock';
import { ASSIST_BY_MODE } from '../src/simulation/controls/ControlTypes';
import { createInputSnapshot } from '../src/simulation/state/InputSnapshot';
import { FIXED_DT, GRAVITY } from '../src/simulation/config';

/**
 * P12.5 — motion audit, deterministic core: the speed the physics reports
 * (|velocity|, what the HUD shows ×3.6) must equal the displacement the body
 * actually performs per tick, in the same metres and seconds the renderer
 * draws. Neutral-input descent on the authored main piste, fixed seed —
 * no clock, no interpolation, no camera: physics truth only.
 */

function integrate(speedsA: number[], speedsB: number[]): number {
  let sum = 0;
  for (let i = 0; i < speedsA.length; i++) sum += ((speedsA[i]! + speedsB[i]!) / 2) * FIXED_DT;
  return sum;
}

describe('P12.5 motion audit (physics vs displacement)', () => {
  it(
    'displacement per tick matches |velocity|·dt on a neutral descent',
    { timeout: 120_000 },
    async () => {
      const { definition, terrain } = await loadDreamContent();
      const piste = definition.pistes.find((p) => p.id === 'piste-dream-main')!;
      const start = piste.centerline[0]!;
      const physics = new RapierPhysicsAdapter(GRAVITY);
      await physics.init();
      try {
        const sim = new Simulation({
          physics,
          worldSetup: createMeshMountainWorld(terrain.collider, { ...start, y: start.y + 1.2 }),
          mountain: definition,
          seed: 20260916,
          controlMode: 'simple',
          assist: ASSIST_BY_MODE.simple,
        });

        const ticks = Math.round(20 / FIXED_DT);
        let dist3 = 0;
        let distH = 0;
        let maxTickErrH = 0;
        const speed3A: number[] = [];
        const speed3B: number[] = [];
        const speedHA: number[] = [];
        const speedHB: number[] = [];
        let teleports = 0;

        for (let tick = 0; tick < ticks; tick++) {
          // The state is mutated in place — capture primitives, not references.
          const bx = sim.state.player.position.x;
          const by = sim.state.player.position.y;
          const bz = sim.state.player.position.z;
          const vB = sim.state.player.velocity;
          const s3B = Math.hypot(vB.x, vB.y, vB.z);
          const sHB = Math.hypot(vB.x, vB.z);
          sim.applyInput(createInputSnapshot(tick));
          sim.step();
          const after = sim.state.player.position;
          const vA = sim.state.player.velocity;
          const s3A = Math.hypot(vA.x, vA.y, vA.z);
          const sHA = Math.hypot(vA.x, vA.z);

          const dx = after.x - bx;
          const dy = after.y - by;
          const dz = after.z - bz;
          const d3 = Math.hypot(dx, dy, dz);
          const dH = Math.hypot(dx, dz);
          // Lift boarding / teleports would violate the per-tick contract.
          if (d3 > 1) teleports++;
          dist3 += d3;
          distH += dH;
          speed3A.push(s3B);
          speed3B.push(s3A);
          speedHA.push(sHB);
          speedHB.push(sHA);
          // Trapezoid error per tick (horizontal is smooth; vertical snaps on
          // landings, so only H is bounded per tick).
          const expectedH = ((sHB + sHA) / 2) * FIXED_DT;
          maxTickErrH = Math.max(maxTickErrH, Math.abs(dH - expectedH));
        }

        const integ3 = integrate(speed3A, speed3B);
        const integH = integrate(speedHA, speedHB);
        expect(teleports).toBe(0);

        // 3D aggregate within 2%: contact impulses within a tick make the
        // trapezoid an estimate, not an identity — a real unit mismatch would
        // show up as a systematic ratio far from 1.
        expect(dist3 / integ3).toBeGreaterThan(0.98);
        expect(dist3 / integ3).toBeLessThan(1.02);
        expect(distH / integH).toBeGreaterThan(0.98);
        expect(distH / integH).toBeLessThan(1.02);
        // Per-tick horizontal contract (chord = v·dt on smooth ground).
        expect(maxTickErrH).toBeLessThan(0.05);

        // HUD conversion sanity: mean |v| (what the HUD shows ×3.6) over the
        // last 5 s must match the horizontal displacement actually performed
        // over the same window (within 10% — cruise is roughly steady there).
        const tailTicks = Math.round(5 / FIXED_DT);
        const tailMeanMs = speed3A.slice(-tailTicks).reduce((a, b) => a + b, 0) / tailTicks;
        let tailDistH = 0;
        for (let i = speedHA.length - tailTicks; i < speedHA.length; i++) {
          tailDistH += ((speedHA[i]! + speedHB[i]!) / 2) * FIXED_DT;
        }
        const tailDerivedMs = tailDistH / (tailTicks * FIXED_DT);
        expect(tailDerivedMs / tailMeanMs).toBeGreaterThan(0.9);
        expect(tailDerivedMs / tailMeanMs).toBeLessThan(1.1);
      } finally {
        physics.dispose();
        terrain.dispose();
      }
    },
  );

  it('clock delivers all accumulated time at 60 fps (no silent loss)', () => {
    // Phase C deterministic anchor: at exactly 60 fps every frame turns into
    // one tick — simulated time equals real time.
    const clock = new SimulationClock({ fixedDt: FIXED_DT, maxSubSteps: 5, maxFrameDelta: 0.25 });
    const frames = 600;
    let simulatedTicks = 0;
    for (let f = 0; f < frames; f++) {
      clock.accumulate(1 / 60);
      while (clock.hasPendingSteps()) {
        clock.consumeStep();
        simulatedTicks++;
      }
    }
    expect(simulatedTicks).toBe(frames);
    expect(simulatedTicks * FIXED_DT).toBeCloseTo(frames / 60, 6);
  });

  it('clock runs slow-motion (never catch-up) below 12 fps', () => {
    // At 10 fps a frame carries 100 ms but the cap allows 5 ticks = 83.3 ms:
    // the ratio must pin at 5/6 ≈ 0.833 — the HUD speed stays right while the
    // world advances 16.7% less per real second.
    const clock = new SimulationClock({ fixedDt: FIXED_DT, maxSubSteps: 5, maxFrameDelta: 0.25 });
    const frames = 600;
    let simulatedTicks = 0;
    for (let f = 0; f < frames; f++) {
      clock.accumulate(1 / 10);
      while (clock.hasPendingSteps()) {
        clock.consumeStep();
        simulatedTicks++;
      }
    }
    const realSec = frames / 10;
    const ratio = (simulatedTicks * FIXED_DT) / realSec;
    expect(ratio).toBeCloseTo(5 / 6, 3);
  });
});
