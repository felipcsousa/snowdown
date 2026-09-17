import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Simulation } from '../../simulation/Simulation';
import { grayboxTrackScenario } from '../../simulation/scenarios/definitions';
import { RapierPhysicsAdapter } from '../../physics/RapierPhysicsAdapter';
import { GRAVITY } from '../../simulation/config';
import { ChaseCamera, type CameraFrameInput } from './ChaseCamera';
import type { testPlayerState } from '../../../tests/helpers/testPlayerState';

const TICKS = 1400;

function frameInput(p: ReturnType<typeof testPlayerState>): CameraFrameInput {
  return {
    position: p.position,
    velocity: p.velocity,
    yaw: p.yaw,
    grounded: p.grounded,
    airtimeSec: p.airtimeSec,
    groundPoint: p.groundPoint,
    edgeAngleDeg: p.board.edgeAngleDeg,
  };
}

/** Angle between where the camera looks and where the player actually is (deg). */
function aimErrorDeg(camera: ChaseCamera, playerPosition: THREE.Vector3): number {
  const toPlayer = playerPosition.clone().sub(camera.camera.position).normalize();
  const viewDir = new THREE.Vector3()
    .subVectors(camera['look'], camera.camera.position)
    .normalize();
  return (Math.acos(Math.max(-1, Math.min(1, toPlayer.dot(viewDir)))) * 180) / Math.PI;
}

describe('ChaseCamera — mira durante a descida (regressão do bug do horizonte)', () => {
  it('o jogador permanece no enquadramento: erro de mira limitado e NÃO crescente', async () => {
    const physics = new RapierPhysicsAdapter(GRAVITY);
    await physics.init();
    try {
      const simulation = new Simulation({
        physics,
        seed: 5,
        worldSetup: grayboxTrackScenario({ ticks: TICKS }).worldSetup,
      });
      const camera = new ChaseCamera(16 / 9);
      const samples: Array<{ tick: number; errorDeg: number }> = [];
      let maxError = 0;

      for (let tick = 1; tick <= TICKS; tick++) {
        simulation.step();
        const p = simulation.state.player;
        // 2 sub-updates por tick: aquece o spring (equivalente a frames de render).
        camera.update(1 / 60, frameInput(p));
        camera.update(1 / 60, frameInput(p));

        // Amostra só em descida firme e no chão (o alvo do look é o jogador).
        if (tick % 100 === 0 && p.grounded && p.velocity.y < -1) {
          const errorDeg = aimErrorDeg(
            camera,
            new THREE.Vector3(p.position.x, p.position.y, p.position.z),
          );
          maxError = Math.max(maxError, errorDeg);
          samples.push({ tick, errorDeg });
        }
      }

      expect(samples.length).toBeGreaterThanOrEqual(5);
      // Bug do horizonte: erro chegava a 31° e CRESCIA (jogador fora do
      // quadro). O bound novo codifica o framing r36 (pedido do usuário:
      // câmera do target — lente baixa e próxima, rider no TERÇO INFERIOR do
      // quadro): com a lente a ~3 m e o look-ahead abrindo a descida, o
      // jogador fica deliberadamente ~15-25° abaixo do eixo de mira. O que
      // continua proibido é o erro crescer ao longo da descida.
      expect(maxError).toBeLessThan(28);

      // E não pode CRESCER ao longo da descida: comparamos o último terço com
      // o primeiro — o bug tinha assinatura monotonicamente crescente.
      const first = samples.slice(0, Math.ceil(samples.length / 3));
      const last = samples.slice(-Math.ceil(samples.length / 3));
      const avgFirst = first.reduce((a, s) => a + s.errorDeg, 0) / first.length;
      const avgLast = last.reduce((a, s) => a + s.errorDeg, 0) / last.length;
      expect(avgLast).toBeLessThan(avgFirst + 3);
    } finally {
      physics.dispose();
    }
  }, 60000);
});
