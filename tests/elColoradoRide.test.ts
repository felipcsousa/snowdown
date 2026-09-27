import { describe, expect, it } from 'vitest';
import { loadElColoradoContent } from './helpers/elColorado';
import { RapierPhysicsAdapter } from '../src/physics/RapierPhysicsAdapter';
import { FIXED_DT, GRAVITY } from '../src/simulation/config';
import { Simulation } from '../src/simulation/Simulation';
import { createMeshMountainWorld } from '../src/simulation/mountain/loader/MeshMountainWorld';
import { ASSIST_BY_MODE } from '../src/simulation/controls/ControlTypes';
import { createInputSnapshot } from '../src/simulation/state/InputSnapshot';

/**
 * P10 §5 — piste quality verified PHYSICALLY on the real GLB collider.
 *
 * A neutral-input descent is the WORST-CASE line: no turns, no speed
 * management, straight down the fall line. The gate pins the terrain
 * geometry fix (P10 groom passes cut repeated unintended launches by ~2x
 * versus the P9.5 surface) without forbidding speed-driven lofting — at
 * 80-110 km/h over 30°+ rolls, ballistic flight is physics, not a defect.
 *
 * Gates per 30 s descent:
 *  - launches (episodes >= 1.2 s):   <= 3 (unintentional ramp feel)
 *  - episodes  (episodes >= 0.25 s): <= 10 (rhythm; was 15-17 before P10)
 */

interface RideSample {
  grounded: boolean;
  speedMs: number;
}

function airborneEpisodes(samples: readonly RideSample[], minEpisodeSec: number): number[] {
  const episodes: number[] = [];
  let current = 0;
  for (const sample of samples) {
    if (!sample.grounded && sample.speedMs > 4) {
      current += 1;
    } else {
      if (current > 0) episodes.push(current * FIXED_DT);
      current = 0;
    }
  }
  if (current > 0) episodes.push(current * FIXED_DT);
  return episodes.filter((sec) => sec >= minEpisodeSec);
}

async function rideDown(
  pisteId: string,
  ticks: number,
  lateralOffset = 0,
): Promise<{
  drop: number;
  maxSpeed: number;
  episodes: number[];
  launches: number[];
}> {
  const { definition, terrain } = await loadElColoradoContent();
  const physics = new RapierPhysicsAdapter(GRAVITY);
  await physics.init();
  try {
    const piste = definition.pistes.find((p) => p.id === pisteId)!;
    const start = piste.centerline[0]!;
    const worldSetup = createMeshMountainWorld(terrain.collider, {
      x: start.x + lateralOffset,
      y: start.y + 1.2,
      z: start.z,
    });
    const simulation = new Simulation({
      physics,
      seed: 20260916,
      worldSetup,
      mountain: definition,
      controlMode: 'simple',
      assist: ASSIST_BY_MODE.simple,
    });

    const samples: RideSample[] = [];
    const startAltitude = simulation.state.player.position.y;
    let drop = 0;
    for (let tick = 0; tick < ticks; tick++) {
      simulation.applyInput(createInputSnapshot(tick));
      simulation.step();
      const p = simulation.state.player;
      samples.push({
        grounded: p.grounded,
        speedMs: Math.hypot(p.velocity.x, p.velocity.y, p.velocity.z),
      });
      drop = startAltitude - p.position.y;
    }
    const maxSpeed = Math.max(...samples.map((s) => s.speedMs));
    return {
      drop,
      maxSpeed,
      episodes: airborneEpisodes(samples, 0.25),
      launches: airborneEpisodes(samples, 1.2),
    };
  } finally {
    physics.dispose();
  }
}

describe('P10 §5 — descida neutra na montanha real (Rapier + GLB)', () => {
  // A contagem de lançamentos de uma única descida neutra é caótica: deltas de
  // centímetros na superfície deslocam a trajetória e re-sortearm os encontros
  // com cumes limítrofes (medido: variantes equivalentes variando 3→14). A
  // mediana sobre offsets laterais mede a PISTA, não o azar da trajetória.
  const OFFSETS = [-8, -4, 0, 4, 8] as const;
  function median(values: readonly number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)]!;
  }

  it(
    'leque central (06): sem rampas involuntárias repetidas na pista (mediana de 5 linhas)',
    { timeout: 600000 },
    async () => {
      const runs = [];
      for (const offset of OFFSETS) {
        runs.push(await rideDown('piste-06', 60 * 30, offset));
      }
      for (const r of runs) {
        expect(r.drop).toBeGreaterThan(120);
        expect(r.maxSpeed).toBeGreaterThan(15);
      }
      expect(median(runs.map((r) => r.launches.length))).toBeLessThanOrEqual(3);
      expect(median(runs.map((r) => r.episodes.length))).toBeLessThanOrEqual(10);
    },
  );

  it(
    'banco do Pingüino (83): desce e mantém contato na maior parte',
    { timeout: 180000 },
    async () => {
      const r = await rideDown('piste-83', 60 * 30);
      expect(r.drop).toBeGreaterThan(50);
      expect(r.launches.length).toBeLessThanOrEqual(3);
      expect(r.episodes.length).toBeLessThanOrEqual(10);
    },
  );
});
