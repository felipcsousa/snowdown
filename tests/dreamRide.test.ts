import { describe, expect, it } from 'vitest';
import {
  buildDreamTerrain,
  DREAM,
  dreamCenterX,
  dreamHeight,
  miradorCenterX,
  pinguinoCenterX,
  zorrosCenterX,
} from '../src/simulation/mountain/dream/dreamMountain';
import { extractMeshTerrain } from '../src/render/mountain/MeshTerrain';
import { RapierPhysicsAdapter } from '../src/physics/RapierPhysicsAdapter';
import { createMeshMountainWorld } from '../src/simulation/mountain/loader/MeshMountainWorld';
import { Simulation } from '../src/simulation/Simulation';
import { ASSIST_BY_MODE } from '../src/simulation/controls/ControlTypes';
import { createInputSnapshot } from '../src/simulation/state/InputSnapshot';
import { FIXED_DT, GRAVITY } from '../src/simulation/config';

function episodes(grounded: boolean[], minTicks: number): number {
  let current = 0; let count = 0;
  for (const onGround of grounded) {
    if (!onGround) current++;
    else { if (current >= minTicks) count++; current = 0; }
  }
  return count + (current >= minTicks ? 1 : 0);
}

/** Neutral 20 s descent on a transplanted green: drop budget, trace tracking,
 *  ground connection — the same contract every groomed lane must satisfy. */
async function expectNeutralDescent(
  pisteId: string,
  centerXAt: (z: number) => number,
): Promise<void> {
  const source = buildDreamTerrain();
  const terrain = extractMeshTerrain(source.scene, source.definition, { smoothGroom: false });
  const piste = source.definition.pistes.find((p) => p.id === pisteId)!;
  const start = piste.centerline[0]!;
  const physics = new RapierPhysicsAdapter(GRAVITY);
  await physics.init();
  try {
    const sim = new Simulation({
      physics,
      worldSetup: createMeshMountainWorld(terrain.collider, { ...start, y: start.y + 1.2 }),
      mountain: source.definition,
      seed: 20260916,
      controlMode: 'simple',
      assist: ASSIST_BY_MODE.simple,
    });
    const y0 = sim.state.player.position.y;
    const grounded: boolean[] = [];
    for (let tick = 0; tick < 20 / FIXED_DT; tick++) {
      sim.applyInput(createInputSnapshot(tick)); sim.step(); grounded.push(sim.state.player.grounded);
    }
    const pos = sim.state.player.position;
    // 16.7° pitch with real glide friction — a free-fall drop would signal a
    // broken ground probe.
    const drop = y0 - pos.y;
    expect(drop).toBeGreaterThan(60);
    expect(drop).toBeLessThan(200);
    // The lane channel steers a neutral rider along the transplanted trace
    // (same 90 m exit gate as the S bend test).
    expect(Math.abs(pos.x - centerXAt(pos.z))).toBeLessThan(90);
    expect(episodes(grounded, Math.ceil(0.25 / FIXED_DT))).toBeLessThanOrEqual(8);
    expect(grounded.filter(Boolean).length / grounded.length).toBeGreaterThan(0.7);
  } finally { physics.dispose(); terrain.dispose(); }
}

describe('DREAM procedural mountain', () => {
  it('publishes a complete definition and sane terrain bounds', { timeout: 120_000 }, () => {
    const source = buildDreamTerrain();
    const terrain = extractMeshTerrain(source.scene, source.definition, { smoothGroom: false });
    expect(source.definition.id).toBe('dream');
    expect(source.definition.pistes).toHaveLength(5);
    expect(source.definition.lifts).toHaveLength(3);
    expect(source.definition.spawnPoints.length).toBeGreaterThanOrEqual(2);
    expect(source.definition.regions.map((r) => r.kind)).toEqual(expect.arrayContaining(['run-start', 'run-finish', 'lift-boarding']));
    expect(terrain.collider.positions.length / 3).toBeLessThan(400_000);
    expect(terrain.bounds.maxY - terrain.bounds.minY).toBeGreaterThan(900);
    expect(terrain.bounds.maxY - terrain.bounds.minY).toBeLessThan(1800);
    expect(terrain.bounds.minX).toBeLessThan(-900);
    expect(terrain.bounds.maxX).toBeGreaterThan(900);
    terrain.dispose();
  });

  it('neutral descent stays connected to the long groomed S', { timeout: 120_000 }, async () => {
    const source = buildDreamTerrain();
    const terrain = extractMeshTerrain(source.scene, source.definition, { smoothGroom: false });
    const start = source.definition.pistes[0]!.centerline[0]!;
    const physics = new RapierPhysicsAdapter(GRAVITY);
    await physics.init();
    try {
      const sim = new Simulation({
        physics,
        worldSetup: createMeshMountainWorld(terrain.collider, { ...start, y: start.y + 1.2 }),
        mountain: source.definition,
        seed: 20260916,
        controlMode: 'simple',
        assist: ASSIST_BY_MODE.simple,
      });
      const y0 = sim.state.player.position.y;
      const grounded: boolean[] = [];
      for (let tick = 0; tick < 20 / FIXED_DT; tick++) {
        sim.applyInput(createInputSnapshot(tick)); sim.step(); grounded.push(sim.state.player.grounded);
      }
      const pos = sim.state.player.position;
      // Descend the groom (16.7° pitch: ~80-130 m vertical in 20 s with real
      // glide friction — a free-fall drop would signal a broken ground probe).
      const drop = y0 - pos.y;
      expect(drop).toBeGreaterThan(60);
      expect(drop).toBeLessThan(200);
      // Neutral-input drift gate for the stronger S bends; this is not a
      // groom-fidelity check (28 m half width + 18 m feather). Stronger
      // curvature pushes a no-input exit of the bend to ~80 m; gate at 90.
      expect(Math.abs(pos.x - dreamCenterX(pos.z))).toBeLessThan(90);
      // Mostly connected: short air episodes only, majority grounded.
      expect(episodes(grounded, Math.ceil(0.25 / FIXED_DT))).toBeLessThanOrEqual(8);
      expect(grounded.filter(Boolean).length / grounded.length).toBeGreaterThan(0.7);
    } finally { physics.dispose(); terrain.dispose(); }
  });

  it('neutral descent rides the real PINGUINO-ZORROS trace end to end', { timeout: 120_000 }, async () => {
    const source = buildDreamTerrain();
    const terrain = extractMeshTerrain(source.scene, source.definition, { smoothGroom: false });
    const pinguino = source.definition.pistes.find((p) => p.id === 'dream-pinguino')!;
    expect(pinguino.centerline.length).toBe(6);
    // The transplanted trace keeps the real Pinguino proportions: 28 m green,
    // ~3.6 km fall line between the rescaled waypoints.
    expect(pinguino.width).toBe(28);
    expect(dreamHeight(-348.8, -400) - dreamHeight(-284.8, -4000)).toBeGreaterThan(1000);
    terrain.dispose();
    await expectNeutralDescent('dream-pinguino', pinguinoCenterX);
  });

  it('ZORROS (PISTE_82) descends west of the Pinguino haul rope', { timeout: 120_000 }, async () => {
    const source = buildDreamTerrain();
    const terrain = extractMeshTerrain(source.scene, source.definition, { smoothGroom: false });
    const zorros = source.definition.pistes.find((p) => p.id === 'dream-zorros')!;
    expect(zorros.width).toBe(26);
    // West anchor clears the Pinguino lift line at x = -420 by ≥ 32 m.
    for (const [x] of zorros.centerline.map((pt) => [pt.x] as const)) {
      expect(x).toBeLessThan(-466);
    }
    terrain.dispose();
    await expectNeutralDescent('dream-zorros', zorrosCenterX);
  });

  it('MIRADOR (PISTE_80) descends the east flank clear of the village', { timeout: 120_000 }, async () => {
    const source = buildDreamTerrain();
    const terrain = extractMeshTerrain(source.scene, source.definition, { smoothGroom: false });
    const mirador = source.definition.pistes.find((p) => p.id === 'dream-mirador')!;
    expect(mirador.width).toBe(30);
    // East anchor clears the VILLAGE PLATEAU lift at x = 430 by ≥ 90 m.
    for (const [x] of mirador.centerline.map((pt) => [pt.x] as const)) {
      expect(x).toBeGreaterThan(520);
    }
    terrain.dispose();
    await expectNeutralDescent('dream-mirador', miradorCenterX);
  });

  it('flattens the base village pad and keeps descents riding into it', () => {
    const source = buildDreamTerrain();
    // Village pad seats (rows, anchor, base terminal, finishes) are FLAT.
    for (const [x, z] of [
      [-320, -4400], [90, -4350], [-130, -4430], [-285, -4475],
      [150, -4328], [-410, -4400], [0, -4450],
    ] as const) {
      expect(Math.abs(dreamHeight(x, z) - 150)).toBeLessThan(0.5);
    }
    // The blend up-slope stays smooth: 100 m above the pad the pitch is the
    // normal runout, not a step.
    const h1 = dreamHeight(-34, -3950);
    const h2 = dreamHeight(-34, -4050);
    expect(h1 - h2).toBeGreaterThan(3);
    expect(h1 - h2).toBeLessThan(40);
  });

  it('bakes solid props into one obstacle collider', () => {
    const source = buildDreamTerrain();
    const terrain = extractMeshTerrain(source.scene, source.definition, { smoothGroom: false });
    // Dream terrain props: pines/rocks/fences scatter (village colliders are
    // baked separately in GameApp from the library dressing).
    expect(terrain.propsCollider).not.toBeNull();
    expect(terrain.propsCollider!.indices.length / 3).toBeGreaterThan(1000);
    terrain.dispose();
  });
});
