import { describe, expect, it } from 'vitest';
import { runScenario } from './Scenario';
import { grayboxTrackScenario } from './definitions';
import { RapierPhysicsAdapter } from '../../src/physics/RapierPhysicsAdapter';
import { GRAVITY } from '../../src/simulation/config';
import { TelemetryRecorder } from '../../src/simulation/telemetry/TelemetryRecorder';
import { GRAYBOX_TRACK, TRACK_SPAWN, buildTrackSegments } from '../fixtures/GrayboxTrack';

/** Longest run of ungrounded ticks (the ramp launch should stand out). */
function longestAirtimeTicks(samples: readonly { grounded: boolean }[]): number {
  let best = 0;
  let current = 0;
  for (const sample of samples) {
    if (!sample.grounded) {
      current += 1;
      best = Math.max(best, current);
    } else {
      current = 0;
    }
  }
  return best;
}

describe('Cenário graybox-track (Rapier)', () => {
  it('desce a pista inteira: ganha velocidade, salta na rampa e pousa', async () => {
    const physics = new RapierPhysicsAdapter(GRAVITY);
    await physics.init();
    try {
      const recorder = new TelemetryRecorder({ scenario: 'graybox-track', seed: 5 });
      const result = runScenario(grayboxTrackScenario({ ticks: 1800 }), { physics, recorder });
      const p = result.finalState.player;

      // Desceu ~42 m de altitude (spawn ~10.6 → zona de pouso ~−30.9).
      expect(p.position.y).toBeLessThan(TRACK_SPAWN.y - 35);
      // Atravessou a rampa e está na zona de pouso (z −198…−240).
      expect(p.position.z).toBeLessThan(-195);
      // Pousou ao final.
      expect(p.grounded).toBe(true);
      expect(p.airtimeSec).toBe(0);

      const samples = recorder.getSamples();
      const maxSpeed = Math.max(...samples.map((s) => s.speed));
      expect(maxSpeed).toBeGreaterThan(10); // encosta de 18° acelera de verdade

      // Voo da rampa: ar por mais de 0.4 s em algum momento.
      expect(longestAirtimeTicks(samples)).toBeGreaterThan(24);

      // Encosta detectada durante a descida (slope > 10° em algum tick).
      expect(Math.max(...samples.map((s) => s.slopeAngle))).toBeGreaterThan(10);
    } finally {
      physics.dispose();
    }
  }, 30000);

  it('é determinístico: duas execuções com a mesma seed produzem estados idênticos', async () => {
    const makeRun = async () => {
      const physics = new RapierPhysicsAdapter(GRAVITY);
      await physics.init();
      try {
        // Input neutro: descida pura pela linha de queda (sem drift lateral).
        return runScenario(grayboxTrackScenario({ ticks: 700, seed: 77 }), { physics });
      } finally {
        physics.dispose();
      }
    };
    const a = await makeRun();
    const b = await makeRun();
    expect(JSON.stringify(a.finalState)).toBe(JSON.stringify(b.finalState));
  }, 30000);

  it('geometria da pista: top face de cada segmento passa pelos waypoints', () => {
    const segments = buildTrackSegments();
    expect(segments).toHaveLength(GRAYBOX_TRACK.points.length - 1);
    // Por construção: center = midpoint − N·(t/2), logo
    // surfaceY no meio do segmento = center.y + cos(p)·(t/2) = midpoint.y.
    GRAYBOX_TRACK.points.slice(0, -1).forEach((a, i) => {
      const b = GRAYBOX_TRACK.points[i + 1]!;
      const segment = segments[i]!;
      const pitch = (segment.pitchDeg * Math.PI) / 180;
      const surfaceY = segment.center.y + Math.cos(pitch) * segment.halfExtents.y;
      expect(surfaceY).toBeCloseTo((a.y + b.y) / 2, 9);
    });
  });
});
