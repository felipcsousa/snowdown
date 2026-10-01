import { describe, expect, it } from 'vitest';
import { RapierPhysicsAdapter } from './RapierPhysicsAdapter';
import { DOWN, GRAVITY, GROUND, PLAYER_CAPSULE, PLAYER_HALF_EXTENT } from '../simulation/config';

const GROUND_MARGIN = 0.2;

describe('RapierPhysicsAdapter (integração WASM)', () => {
  it('inicializa e simula queda até repousar no chão com grounded', async () => {
    const adapter = new RapierPhysicsAdapter(GRAVITY);
    await adapter.init();

    adapter.createBody({
      bodyType: 'fixed',
      shape: { kind: 'cuboid', halfExtents: GROUND.halfExtents },
      position: GROUND.position,
      friction: 0,
    });
    const player = adapter.createBody({
      bodyType: 'dynamic',
      shape: {
        kind: 'capsule',
        halfHeight: PLAYER_CAPSULE.halfHeight,
        radius: PLAYER_CAPSULE.radius,
      },
      position: PLAYER_CAPSULE.spawn,
      lockRotations: true,
    });

    let grounded = false;
    for (let i = 0; i < 180; i++) {
      adapter.step(1 / 60);
      const pos = adapter.getTranslation(player);
      grounded = adapter.raycast(pos, DOWN, PLAYER_HALF_EXTENT + GROUND_MARGIN, player) !== null;
    }

    const pos = adapter.getTranslation(player);
    expect(pos.y).toBeGreaterThan(0.7);
    expect(pos.y).toBeLessThan(0.95);
    expect(grounded).toBe(true);

    adapter.dispose();
  });

  it('raycast detecta o chão a partir do ar com normal apontando para cima', async () => {
    const adapter = new RapierPhysicsAdapter(GRAVITY);
    await adapter.init();
    adapter.createBody({
      bodyType: 'fixed',
      shape: { kind: 'cuboid', halfExtents: GROUND.halfExtents },
      position: GROUND.position,
    });
    // O broad-phase só é reconstruído em step(); consultas antes disso não enxergam os colliders.
    adapter.step(1 / 60);

    const hit = adapter.raycast({ x: 0, y: 5, z: 0 }, DOWN, 10);
    expect(hit).not.toBeNull();
    expect(hit!.distance).toBeCloseTo(5, 2);
    expect(hit!.normal.y).toBeCloseTo(1, 2);

    adapter.dispose();
  });

  it('setLinvel desloca o corpo dinâmico', async () => {
    const adapter = new RapierPhysicsAdapter(GRAVITY);
    await adapter.init();
    adapter.createBody({
      bodyType: 'fixed',
      shape: { kind: 'cuboid', halfExtents: GROUND.halfExtents },
      position: GROUND.position,
    });
    const player = adapter.createBody({
      bodyType: 'dynamic',
      shape: {
        kind: 'capsule',
        halfHeight: PLAYER_CAPSULE.halfHeight,
        radius: PLAYER_CAPSULE.radius,
      },
      position: PLAYER_CAPSULE.spawn,
      lockRotations: true,
      friction: 0,
    });

    for (let i = 0; i < 120; i++) adapter.step(1 / 60); // assentar
    adapter.setLinvel(player, { x: 2, y: 0, z: 0 });
    for (let i = 0; i < 30; i++) adapter.step(1 / 60);

    expect(adapter.getTranslation(player).x).toBeGreaterThan(0.5);
    adapter.dispose();
  });

  it('createBody sem init() lança erro claro', () => {
    const adapter = new RapierPhysicsAdapter(GRAVITY);
    expect(() =>
      adapter.createBody({
        bodyType: 'fixed',
        shape: { kind: 'cuboid', halfExtents: { x: 1, y: 1, z: 1 } },
        position: { x: 0, y: 0, z: 0 },
      }),
    ).toThrow(/init/);
  });

  it('createTrimeshCollider (P9): raycast encontra o mesh GLB na altura esperada', async () => {
    const adapter = new RapierPhysicsAdapter(GRAVITY);
    await adapter.init();

    // plano y=2 (dois triângulos +y-facing), como o TERRAIN_GAME do Blender
    const positions = new Float32Array([-10, 2, -10, 10, 2, -10, -10, 2, 10, 10, 2, 10]);
    const indices = new Uint32Array([0, 2, 1, 1, 2, 3]);
    adapter.createTrimeshCollider({ positions, indices });
    adapter.step(1 / 60); // reconstrói o broad-phase

    const hit = adapter.raycast({ x: 3, y: 8, z: 4 }, DOWN, 20);
    expect(hit).not.toBeNull();
    expect(hit!.distance).toBeCloseTo(6, 2);
    expect(hit!.normal.y).toBeCloseTo(1, 2);

    adapter.dispose();
  });
});

it('camera ground queries ignore overhead scenery but retain terrain and park surfaces', async () => {
  const physics = new RapierPhysicsAdapter(GRAVITY);
  await physics.init();
  try {
    const plane = (y: number, querySurface: 'ground' | 'obstacle') => ({
      positions: new Float32Array([-4, y, -4, -4, y, 4, 4, y, -4, 4, y, 4]),
      indices: new Uint32Array([0, 1, 2, 2, 1, 3]),
      querySurface,
    });
    physics.createTrimeshCollider(plane(0, 'ground'));
    physics.createTrimeshCollider(plane(1, 'ground'));
    physics.createTrimeshCollider(plane(5, 'obstacle'));
    physics.step(1 / 60);
    expect(physics.raycast({ x: 0, y: 10, z: 0 }, DOWN, 20)?.distance).toBeCloseTo(5);
    expect(
      physics.raycast({ x: 0, y: 10, z: 0 }, DOWN, 20, undefined, 'ground')?.distance,
    ).toBeCloseTo(9);
  } finally {
    physics.dispose();
  }
});
