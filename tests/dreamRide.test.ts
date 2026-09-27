import { describe, expect, it } from 'vitest';
import {
  dreamCenterX,
  miradorCenterX,
  pinguinoCenterX,
  zorrosCenterX,
} from '../src/simulation/mountain/dream/dreamMountain';
import { loadDreamContent } from './helpers/dream';
import { RapierPhysicsAdapter } from '../src/physics/RapierPhysicsAdapter';
import { createMeshMountainWorld } from '../src/simulation/mountain/loader/MeshMountainWorld';
import { Simulation } from '../src/simulation/Simulation';
import { ASSIST_BY_MODE } from '../src/simulation/controls/ControlTypes';
import { createInputSnapshot } from '../src/simulation/state/InputSnapshot';
import { FIXED_DT, GRAVITY } from '../src/simulation/config';

/**
 * P12.2 — ride gates on the AUTHORED dream terrain (Blender GLB → Rapier).
 * The authored surface must preserve the P11 rideability contract: every
 * groomed lane descends connected (neutral input stays in the channel, no
 * accidental launches), the base pad stays flat, and the collider is the
 * same surface the renderer shows (ADR-019).
 */

function episodes(grounded: boolean[], minTicks: number): number {
  let current = 0;
  let count = 0;
  for (const onGround of grounded) {
    if (!onGround) current++;
    else {
      if (current >= minTicks) count++;
      current = 0;
    }
  }
  return count + (current >= minTicks ? 1 : 0);
}

/** Neutral 20 s descent on a groomed lane: drop budget, trace tracking,
 *  ground connection — the same contract every lane must satisfy. */
async function expectNeutralDescent(
  pisteId: string,
  centerXAt: (z: number) => number,
): Promise<void> {
  const { definition, terrain } = await loadDreamContent();
  const piste = definition.pistes.find((p) => p.id === pisteId)!;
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
    const y0 = sim.state.player.position.y;
    const grounded: boolean[] = [];
    for (let tick = 0; tick < 20 / FIXED_DT; tick++) {
      sim.applyInput(createInputSnapshot(tick));
      sim.step();
      grounded.push(sim.state.player.grounded);
    }
    const pos = sim.state.player.position;
    // 16.7° pitch with real glide friction — a free-fall drop would signal a
    // broken ground probe.
    const drop = y0 - pos.y;
    expect(drop).toBeGreaterThan(60);
    expect(drop).toBeLessThan(200);
    // The lane channel steers a neutral rider along the trace.
    expect(Math.abs(pos.x - centerXAt(pos.z))).toBeLessThan(90);
    expect(episodes(grounded, Math.ceil(0.25 / FIXED_DT))).toBeLessThanOrEqual(8);
    expect(grounded.filter(Boolean).length / grounded.length).toBeGreaterThan(0.7);
  } finally {
    physics.dispose();
    terrain.dispose();
  }
}

describe('DREAM authored mountain (P12.2 GLB)', () => {
  it(
    'publishes the authored definition and sane terrain bounds',
    { timeout: 120_000 },
    async () => {
      const { definition, terrain } = await loadDreamContent();
      expect(definition.id).toBe('dream');
      expect(definition.name).toBe('DREAM Alpine Resort');
      expect(definition.pistes.map((p) => p.id).sort()).toEqual([
        'piste-dream-main',
        'piste-dream-mirador',
        'piste-dream-pinguino',
        'piste-dream-village',
        'piste-dream-zorros',
      ]);
      expect(definition.lifts).toHaveLength(3);
      expect(definition.spawnPoints.length).toBeGreaterThanOrEqual(4);
      expect(definition.regions.map((r) => r.kind)).toEqual(
        expect.arrayContaining(['run-start', 'run-finish', 'lift-boarding']),
      );
      // P12.1 B: every start gate declares its finishes.
      for (const region of definition.regions.filter((r) => r.kind === 'run-start')) {
        expect(region.finishRegionIds.length).toBeGreaterThan(0);
      }
      expect(terrain.collider.positions.length / 3).toBeLessThan(400_000);
      expect(terrain.bounds.maxY - terrain.bounds.minY).toBeGreaterThan(900);
      expect(terrain.bounds.minX).toBeLessThan(-900);
      expect(terrain.bounds.maxX).toBeGreaterThan(900);
      // Closed world: the authored horizon layers ship in the GLB.
      expect(terrain.horizon.children.length).toBeGreaterThanOrEqual(3);
      // Groom footprint authored in the UV (contract TEXCOORD_0.u).
      const groom = terrain.mesh.geometry.getAttribute('groomW')!;
      expect(groom).toBeDefined();
      let maxGroom = 0;
      for (let i = 0; i < groom.count; i++) maxGroom = Math.max(maxGroom, groom.getX(i));
      expect(maxGroom).toBeGreaterThan(0.9);
      terrain.dispose();
    },
  );

  it('neutral descent stays connected to the long groomed S', { timeout: 120_000 }, async () => {
    const { definition, terrain } = await loadDreamContent();
    const start = definition.pistes.find((p) => p.id === 'piste-dream-main')!.centerline[0]!;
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
      const y0 = sim.state.player.position.y;
      const grounded: boolean[] = [];
      for (let tick = 0; tick < 20 / FIXED_DT; tick++) {
        sim.applyInput(createInputSnapshot(tick));
        sim.step();
        grounded.push(sim.state.player.grounded);
      }
      const pos = sim.state.player.position;
      const drop = y0 - pos.y;
      expect(drop).toBeGreaterThan(60);
      expect(drop).toBeLessThan(200);
      expect(Math.abs(pos.x - dreamCenterX(pos.z))).toBeLessThan(90);
      expect(episodes(grounded, Math.ceil(0.25 / FIXED_DT))).toBeLessThanOrEqual(8);
      expect(grounded.filter(Boolean).length / grounded.length).toBeGreaterThan(0.7);
    } finally {
      physics.dispose();
      terrain.dispose();
    }
  });

  it(
    'neutral descent rides the real PINGUINO-ZORROS trace end to end',
    { timeout: 120_000 },
    async () => {
      const { definition, terrain } = await loadDreamContent();
      const pinguino = definition.pistes.find((p) => p.id === 'piste-dream-pinguino')!;
      expect(pinguino.width).toBe(28);
      // The transplanted trace keeps the real Pinguino proportions: ~3.6 km of
      // fall line between the rescaled waypoints (surface query, not formula).
      const head = pinguino.centerline[0]!;
      const tail = pinguino.centerline[pinguino.centerline.length - 1]!;
      expect(terrain.groundYAt(head.x, head.z) - terrain.groundYAt(tail.x, tail.z)).toBeGreaterThan(
        1000,
      );
      terrain.dispose();
      await expectNeutralDescent('piste-dream-pinguino', pinguinoCenterX);
    },
  );

  it(
    'ZORROS (PISTE_82) descends west of the Pinguino haul rope',
    { timeout: 120_000 },
    async () => {
      const { definition, terrain } = await loadDreamContent();
      const zorros = definition.pistes.find((p) => p.id === 'piste-dream-zorros')!;
      expect(zorros.width).toBe(26);
      for (const [x] of zorros.centerline.map((pt) => [pt.x] as const)) {
        expect(x).toBeLessThan(-466);
      }
      terrain.dispose();
      await expectNeutralDescent('piste-dream-zorros', zorrosCenterX);
    },
  );

  it(
    'MIRADOR (PISTE_80) descends the east flank clear of the village',
    { timeout: 120_000 },
    async () => {
      const { definition, terrain } = await loadDreamContent();
      const mirador = definition.pistes.find((p) => p.id === 'piste-dream-mirador')!;
      expect(mirador.width).toBe(30);
      for (const [x] of mirador.centerline.map((pt) => [pt.x] as const)) {
        expect(x).toBeGreaterThan(520);
      }
      terrain.dispose();
      await expectNeutralDescent('piste-dream-mirador', miradorCenterX);
    },
  );

  it('keeps the base village pad flat under the village seats', { timeout: 120_000 }, async () => {
    const { terrain } = await loadDreamContent();
    for (const [x, z] of [
      [-320, -4400],
      [90, -4350],
      [-130, -4430],
      [-285, -4475],
      [150, -4328],
      [-410, -4400],
      [0, -4450],
    ] as const) {
      expect(Math.abs(terrain.groundYAt(x, z) - 150)).toBeLessThan(0.6);
    }
    // The base-basin wall (south moraine) rises behind the village.
    expect(terrain.groundYAt(0, -4870)).toBeGreaterThan(200);
    // West/east spines close the world above the lanes.
    expect(terrain.groundYAt(-820, -900)).toBeGreaterThan(1000);
    expect(terrain.groundYAt(900, -800)).toBeGreaterThan(1000);
    terrain.dispose();
  });

  it('bakes solid props into one obstacle collider', { timeout: 120_000 }, async () => {
    const { terrain } = await loadDreamContent();
    expect(terrain.propsCollider).not.toBeNull();
    expect(terrain.propsCollider!.indices.length / 3).toBeGreaterThan(1000);
    terrain.dispose();
  });
});
