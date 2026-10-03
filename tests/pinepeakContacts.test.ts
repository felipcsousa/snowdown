import { describe, expect, it } from 'vitest';
import { RapierPhysicsAdapter } from '../src/physics/RapierPhysicsAdapter';
import { Simulation } from '../src/simulation/Simulation';
import { DOWN, FIXED_DT, GRAVITY, PLAYER_CAPSULE } from '../src/simulation/config';
import { createPinePeakWorld } from '../src/app/pinepeakBundle';
import { world } from './helpers/pinepeakAutopilot';
import { terrainMeshHeightAt } from '../src/simulation/mountain/TerrainGrid';
import { villageCollisionGeometry } from '../src/render/mountain/pinepeak/pinepeakVillage';
import { VILLAGE_MODEL_SIZE } from '../src/render/mountain/pinepeak/villageCollisionTemplates';

const mountainWorld = world();

describe('PinePeak contact audit on shipping Rapier geometry', () => {
  it(
    'matches both rendered triangles in EVERY terrain cell, including off-piste',
    { timeout: 60_000 },
    async () => {
      const { mountain } = mountainWorld;
      const physics = new RapierPhysicsAdapter(GRAVITY);
      await physics.init();
      try {
        physics.createTerrainCollider(mountain.terrain.grid);
        physics.step(FIXED_DT);
        const grid = mountain.terrain.grid;
        let checked = 0,
          worst = 0;
        for (let r = 0; r < grid.rows - 1; r++) {
          for (let c = 0; c < grid.cols - 1; c++) {
            for (const t of [1 / 3, 2 / 3]) {
              const x = grid.originX + (c + t) * grid.cellSize;
              const z = grid.originZ + (r + t) * grid.cellSize;
              const y = terrainMeshHeightAt(grid, x, z);
              const hit = physics.raycast({ x, y: y + 10, z }, DOWN, 20);
              if (!hit) throw new Error(`Missing terrain at ${x}, ${z}`);
              worst = Math.max(worst, Math.abs(hit.distance - 10));
              checked++;
            }
          }
        }
        expect(checked).toBe((grid.cols - 1) * (grid.rows - 1) * 2);
        expect(worst).toBeLessThan(0.002);
        console.log(
          `[contact audit] ${checked} terrain triangles; worst mismatch ${(worst * 1000).toFixed(2)} mm`,
        );
      } finally {
        physics.dispose();
      }
    },
  );

  it('starts higher and rolls downhill without any skating input', async () => {
    const { mountain, obstacles, rideable } = mountainWorld;
    const spawn = mountain.definition.spawnPoints.find((s) => s.id === 'spawn-summit')!;
    expect(spawn.position.y).toBeGreaterThan(640);
    const physics = new RapierPhysicsAdapter(GRAVITY);
    await physics.init();
    try {
      const sim = new Simulation({
        physics,
        worldSetup: createPinePeakWorld(mountain, obstacles, rideable),
        mountain: mountain.definition,
        controlMode: 'simple',
      });
      for (let tick = 0; tick < 8 / FIXED_DT; tick++) {
        sim.step();
        expect(sim.state.player.condition).toBe('RIDING');
        expect(
          sim.state.player.position.y -
            mountain.terrain.heightAt(sim.state.player.position.x, sim.state.player.position.z),
        ).toBeGreaterThan(0.65);
      }
      const p = sim.state.player;
      const travel = Math.hypot(p.position.x - spawn.position.x, p.position.z - spawn.position.z);
      const speed = Math.hypot(p.velocity.x, p.velocity.z);
      console.log(
        `[spawn] ${travel.toFixed(1)} m in 8 s, ${(speed * 3.6).toFixed(1)} km/h, no skating`,
      );
      expect(travel).toBeGreaterThan(20);
      expect(speed).toBeGreaterThan(5);
    } finally {
      physics.dispose();
    }
  });

  it('cannot tunnel through any village building from any of its four sides at 180 km/h', async () => {
    const scenery = mountainWorld.scenery;
    let checked = 0;
    for (const b of scenery.village) {
      const physics = new RapierPhysicsAdapter({ x: 0, y: 0, z: 0 });
      await physics.init();
      const geometry = villageCollisionGeometry(b);
      try {
        // Isolate each building: sliding around a neighbouring house is
        // valid movement, and must not be mistaken for tunnelling.
        physics.createTrimeshCollider({
          positions: geometry.getAttribute('position').array as Float32Array,
          indices: geometry.index
            ? new Uint32Array(geometry.index.array)
            : Uint32Array.from({ length: geometry.getAttribute('position').count }, (_, i) => i),
          querySurface: 'obstacle',
        });
        const body = physics.createBody({
          bodyType: 'dynamic',
          shape: {
            kind: 'capsule',
            halfHeight: PLAYER_CAPSULE.halfHeight,
            radius: PLAYER_CAPSULE.radius,
          },
          position: { x: 0, y: 1000, z: 0 },
          lockRotations: true,
          ccd: true,
          friction: 0,
          restitution: 0,
        });
        physics.step(FIXED_DT);
        for (const [lx, lz] of [
          [0, 1],
          [0, -1],
          [1, 0],
          [-1, 0],
        ]) {
          const dx = Math.cos(b.spec.yaw) * lx! + Math.sin(b.spec.yaw) * lz!;
          const dz = -Math.sin(b.spec.yaw) * lx! + Math.cos(b.spec.yaw) * lz!;
          const origin = { x: b.spec.x + dx * 30, y: b.baseY + 2.5, z: b.spec.z + dz * 30 };
          const dir = { x: -dx, y: 0, z: -dz };
          const hit = physics.raycast(origin, dir, 40, body);
          expect(hit, `${b.spec.type ?? b.spec.kind} side ${lx},${lz}`).not.toBeNull();
          physics.setTranslation(body, origin);
          physics.setLinvel(body, { x: dir.x * 50, y: 0, z: dir.z * 50 });
          for (let tick = 0; tick < 60; tick++) {
            physics.step(FIXED_DT);
            const p = physics.getTranslation(body);
            const point = {
              x: origin.x + dir.x * hit!.distance,
              y: origin.y,
              z: origin.z + dir.z * hit!.distance,
            };
            const n = hit!.normal;
            const separation =
              (p.x - point.x) * n.x + (p.y - point.y) * n.y + (p.z - point.z) * n.z;
            const support = PLAYER_CAPSULE.radius + PLAYER_CAPSULE.halfHeight * Math.abs(n.y);
            // Sliding up an A-frame roof is valid: compare against its
            // actual contact plane, rather than blocking horizontal travel.
            expect(
              separation,
              `${b.spec.type ?? b.spec.kind} side ${lx},${lz} tick ${tick}`,
            ).toBeGreaterThan(support - 0.05);
          }
          checked++;
        }
      } finally {
        geometry.dispose();
        physics.dispose();
      }
    }
    console.log(`[contact audit] ${checked} high-speed building approaches`);
  });

  it('keeps the authored contact meshes inside the per-model triangle budget', () => {
    let total = 0;
    const perKind = new Map<string, number>();
    for (const b of mountainWorld.scenery.village) {
      const geometry = villageCollisionGeometry(b);
      const tris = geometry.index
        ? geometry.index.count / 3
        : geometry.getAttribute('position').count / 3;
      geometry.dispose();
      total += tris;
      const key = b.spec.type ?? b.spec.kind ?? 'chalet';
      perKind.set(key, (perKind.get(key) ?? 0) + tris);
    }
    console.log(
      `[contact audit] village contacts ${total} triangles · ` +
        [...perKind.entries()].map(([k, v]) => `${k} ${Math.round(v)}`).join(' '),
    );
    // The pre-budget collider shipped 179,632 triangles for 43 buildings
    // (the sculpted visual snow); gutting it entirely would bring back the
    // tunnelling the approach tests above catch. The budget sits between.
    expect(mountainWorld.scenery.village.length).toBeGreaterThan(30);
    expect(total).toBeGreaterThan(2500);
    expect(total).toBeLessThan(25000);
  });

  it('keeps roof slopes above the walls instead of full-height footprint boxes', async () => {
    const size = VILLAGE_MODEL_SIZE.AFRAME;
    const spec = {
      x: 0,
      z: 0,
      yaw: 0,
      width: size.width,
      depth: size.depth,
      floors: 2,
      wood: 0x7b4a2b,
      type: 'AFRAME' as const,
    };
    const geometry = villageCollisionGeometry({
      spec,
      baseY: 0,
      footprint: { x: 0, y: 0, z: 0, yaw: 0, ...size },
    });
    const physics = new RapierPhysicsAdapter(GRAVITY);
    await physics.init();
    try {
      physics.createTrimeshCollider({
        positions: geometry.getAttribute('position').array as Float32Array,
        indices: geometry.index
          ? new Uint32Array(geometry.index.array)
          : Uint32Array.from({ length: geometry.getAttribute('position').count }, (_, i) => i),
        querySurface: 'obstacle',
      });
      physics.step(FIXED_DT);
      // Straight walls as high as a rider reaches…
      const wallAt = (y: number): number =>
        20 - physics.raycast({ x: 20, y, z: 0 }, { x: -1, y: 0, z: 0 }, 40)!.distance;
      expect(wallAt(0.5)).toBeCloseTo(wallAt(4), 2);
      // …and above them the A of the roof, not a box as tall as its ridge.
      const center = physics.raycast({ x: 0, y: 15, z: 0 }, DOWN, 20)!;
      const side = physics.raycast({ x: 3.5, y: 15, z: 0 }, DOWN, 20)!;
      expect(center.distance).toBeLessThan(side.distance - 2);
      expect(physics.raycast({ x: 3.5, y: 8, z: 20 }, { x: 0, y: 0, z: -1 }, 40)).toBeNull();
    } finally {
      geometry.dispose();
      physics.dispose();
    }
  });
});
