import { describe, expect, it } from 'vitest';
import { Simulation } from '../../simulation/Simulation';
import { constantInput } from '../../simulation/scenarios/Scenario';
import { constantSlopeScenario } from '../../simulation/scenarios/definitions';
import { RapierPhysicsAdapter } from '../../physics/RapierPhysicsAdapter';
import { GRAVITY } from '../../simulation/config';
import { ChaseCamera } from '../cameras/ChaseCamera';
import { windGain, speedLinesIntensity } from '../cameras/cameraTuning';

/**
 * Debug capture (milestone criterion): runs the real graybox descent through
 * the REAL ChaseCamera and records the motion-perception signature at the
 * moment speed crosses 30 / 60 / 90 km/h. Physics untouched — the differences
 * below are 100% presentation (FOV, roll, wind, speed lines).
 */
interface MotionCapture {
  speedKmh: number;
  fovDeg: number;
  rollDeg: number;
  windGain01: number;
  speedLines01: number;
  tick: number;
}

function captureAtSpeeds(
  targets: readonly number[],
  simulation: Simulation,
  camera: ChaseCamera,
): MotionCapture[] {
  const captures: MotionCapture[] = [];
  const reached = new Set<number>();

  for (let tick = 0; tick < 1800 && captures.length < targets.length; tick++) {
    simulation.applyInput(constantInput({ tuck: 1 })(tick));
    simulation.step();
    const player = simulation.state.player;
    const speedKmh = Math.hypot(player.velocity.x, player.velocity.y, player.velocity.z) * 3.6;

    for (const target of targets) {
      if (!reached.has(target) && speedKmh >= target) {
        reached.add(target);
        // Aquece a câmera até a velocidade atual (o spring precisa assentar).
        for (let warm = 0; warm < 90; warm++) {
          camera.update(
            1 / 60,
            {
              position: player.position,
              velocity: player.velocity,
              yaw: player.yaw,
              grounded: player.grounded,
              airtimeSec: player.airtimeSec,
              groundPoint: player.groundPoint,
              edgeAngleDeg: player.board.edgeAngleDeg,
            },
            undefined,
          );
        }
        captures.push({
          speedKmh: speedKmh,
          fovDeg: camera.info.fovDeg,
          rollDeg: camera.info.rollDeg,
          windGain01: windGain(speedKmh),
          speedLines01: speedLinesIntensity(speedKmh),
          tick,
        });
        break;
      }
    }
  }
  return captures;
}

describe('Debug capture — percepção de movimento a 30/60/90 km/h', () => {
  it('assinaturas distintas sem alterar a física', async () => {
    const physics = new RapierPhysicsAdapter(GRAVITY);
    await physics.init();
    try {
      // Encosta de 25° + tuck: configuração que alcança 90 km/h (a graybox
      // satura ~80 com drag padrão).
      const simulation = new Simulation({
        physics,
        seed: 5,
        worldSetup: constantSlopeScenario({ angleDeg: -25, ticks: 1800 }).worldSetup,
      });
      const captures = captureAtSpeeds([30, 60, 90], simulation, new ChaseCamera(16 / 9));

      const table = captures
        .map(
          (c) =>
            `${c.speedKmh.toFixed(1).padStart(5)} km/h @ tick ${String(c.tick).padStart(4)}: ` +
            `fov ${c.fovDeg.toFixed(1)}° · roll ${c.rollDeg.toFixed(1)}° · ` +
            `wind ${c.windGain01.toFixed(3)} · lines ${(c.speedLines01 * 100).toFixed(0)}%`,
        )
        .join('\n');
      console.log(`\n[debug capture] assinatura de percepção de movimento:\n${table}\n`);

      expect(captures).toHaveLength(3);
      // Física idêntica, percepção progressivamente distinta:
      expect(captures[1]!.fovDeg).toBeGreaterThan(captures[0]!.fovDeg + 1.5);
      expect(captures[2]!.fovDeg).toBeGreaterThan(captures[1]!.fovDeg + 2.5);
      expect(captures[2]!.windGain01).toBeGreaterThan(captures[1]!.windGain01);
      expect(captures[1]!.windGain01).toBeGreaterThan(captures[0]!.windGain01);
      // Faixa de feedback 45-85 km/h: linhas nascem no meio da descida.
      expect(captures[0]!.speedLines01).toBe(0);
      expect(captures[1]!.speedLines01).toBeGreaterThan(0);
      expect(captures[2]!.speedLines01).toBeGreaterThan(captures[1]!.speedLines01);
    } finally {
      physics.dispose();
    }
  }, 60000);
});
