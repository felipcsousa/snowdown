import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Simulation } from '../../simulation/Simulation';
import { grayboxTrackScenario } from '../../../tests/scenarios/definitions';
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
      // continua proibido é o erro crescer ao longo da descida. P12.5: a
      // composição aproximou ainda mais da referência (rider ~42% do quadro,
      // lente 3,3 m/2,15 m) — o pico medido foi 28,8°; teto 30°.
      expect(maxError).toBeLessThan(30);

      // E não pode CRESCER ao longo da descida: comparamos o último terço com
      // o primeiro — o bug tinha assinatura monotonicamente crescente e SEM
      // teto (31°+ até sair do quadro). P12.5: a lente mais próxima da
      // referência (rider ~43% do quadro, lag 100% cancelado por lead de
      // render) amplia a geometria do look-ahead com a velocidade — deriva
      // LIMITADA (~5° numa descida inteira, teto absoluto de 30° acima); a
      // guarda continua existindo para caçar crescimento descontrolado.
      const first = samples.slice(0, Math.ceil(samples.length / 3));
      const last = samples.slice(-Math.ceil(samples.length / 3));
      const avgFirst = first.reduce((a, s) => a + s.errorDeg, 0) / first.length;
      const avgLast = last.reduce((a, s) => a + s.errorDeg, 0) / last.length;
      expect(avgLast).toBeLessThan(avgFirst + 6);
    } finally {
      physics.dispose();
    }
  }, 60000);
});

it('does not lift the lens onto a start gate when its footprint crosses underneath', () => {
  const camera = new ChaseCamera(16 / 9);
  const reference = new ChaseCamera(16 / 9);
  for (let frame = 0; frame < 180; frame++) {
    const input: CameraFrameInput = {
      position: { x: 0, y: 0.85, z: -frame * 0.15 },
      velocity: { x: 0, y: 0, z: -9 },
      yaw: 0,
      grounded: true,
      airtimeSec: 0,
      edgeAngleDeg: 0,
      groundPoint: { x: 0, y: 0, z: -frame * 0.15 },
    };
    const ground = (origin: { y: number }) => origin.y;
    const scenery = (origin: { y: number; z: number }, dir: { y: number }) =>
      dir.y < -0.9 && Math.abs(origin.z + 10) < 0.5 ? origin.y - 5 : null;
    camera.update(1 / 60, input, scenery, ground);
    reference.update(1 / 60, input, () => null, ground);
    expect(camera.camera.position.distanceTo(reference.camera.position)).toBeLessThan(1e-6);
  }
});

describe('ChaseCamera — obstrução entre o rider e a lente', () => {
  const DT = 1 / 60;
  const SPEED = 22;

  /** Straight run down a 20° slope; returns the lens→rider distance per frame. */
  function ride(frames: number, probe: (frame: number) => number | null): number[] {
    const camera = new ChaseCamera(16 / 9);
    const vy = -Math.sin(0.35) * SPEED;
    const vz = -Math.cos(0.35) * SPEED;
    const dists: number[] = [];
    for (let f = 0; f < frames; f++) {
      const position = { x: 0, y: vy * f * DT, z: vz * f * DT };
      camera.update(
        DT,
        {
          position,
          velocity: { x: 0, y: vy, z: vz },
          yaw: 0,
          grounded: true,
          airtimeSec: 0,
          groundPoint: { x: 0, y: position.y - 0.9, z: position.z },
          edgeAngleDeg: 0,
        },
        () => probe(f),
        () => null,
      );
      dists.push(camera.camera.position.distanceTo(new THREE.Vector3(0, position.y, position.z)));
    }
    return dists;
  }

  function maxStep(dists: number[], from: number): number {
    let max = 0;
    for (let i = from + 1; i < dists.length; i++) {
      max = Math.max(max, Math.abs(dists[i]! - dists[i - 1]!));
    }
    return max;
  }

  it('postes cruzando o raio por poucos frames não mexem na lente', () => {
    const free = ride(600, () => null);
    const poles = ride(600, (f) => (f % 40 < 3 ? 1.5 : null));
    for (let i = 200; i < 600; i++) expect(poles[i]).toBeCloseTo(free[i]!, 6);
  });

  it('uma parede persistente aproxima a lente sem saltos', () => {
    const free = ride(600, () => null);
    const wall = ride(600, (f) => (f >= 300 && f < 420 ? 1.6 : null));
    expect(wall[410]!).toBeLessThan(free[410]! - 1);
    // Buzz + spring settle move the lens a few cm per frame; a dropped lead
    // or a snapped spring would show up as a jump of metres.
    expect(maxStep(wall, 200)).toBeLessThan(0.4);
    expect(wall[599]!).toBeCloseTo(free[599]!, 1);
  });
});
