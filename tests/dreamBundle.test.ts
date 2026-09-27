import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildDreamBundle } from '../src/app/dreamBundle';
import type { Renderer } from '../src/render/Renderer';
import { TerrainHeightQuery } from '../src/render/mountain/HeightQuery';
import { extractMeshTerrain, type MeshTerrain } from '../src/render/mountain/MeshTerrain';
import type { MountainDefinition } from '../src/simulation/mountain/MountainDefinition';
import { StubPhysicsWorld } from './helpers/StubPhysicsWorld';

vi.mock('../src/render/mountain/MeshTerrain', () => ({ extractMeshTerrain: vi.fn() }));
vi.mock('../src/render/mountain/dream/dreamLibrary', () => ({
  buildDreamDressing: () => new THREE.Group(),
}));

afterEach(() => vi.restoreAllMocks());

describe('buildDreamBundle', () => {
  it('attach recebe groundYAt indexada sobre o mesmo collider, sem full raycast', async () => {
    // Two non-coplanar triangles: interpolation must follow the actual mesh,
    // not a flat height or an analytic/procedural substitute.
    const positions = new Float32Array([0, 10, 0, 0, 30, 8, 8, 18, 0, 8, 50, 8]);
    const indices = new Uint32Array([0, 1, 2, 2, 1, 3]);
    const collider = { positions, indices };
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    const material = new THREE.MeshBasicMaterial();
    const mesh = new THREE.Mesh(geometry, material);
    const raycaster = new THREE.Raycaster();
    const originalGroundYAt = vi.fn((x: number, z: number) => {
      raycaster.set(new THREE.Vector3(x, 100, z), new THREE.Vector3(0, -1, 0));
      return raycaster.intersectObject(mesh, false)[0]?.point.y ?? Number.NaN;
    });
    const meshTerrain: MeshTerrain = {
      mesh,
      collider,
      horizon: new THREE.Group(),
      props: new THREE.Group(),
      propsCollider: null,
      horizonMaterials: [],
      bounds: { minX: 0, maxX: 8, minY: 10, maxY: 50, minZ: 0, maxZ: 8 },
      groundYAt: originalGroundYAt,
      setDebugTint: vi.fn(),
      dispose: vi.fn(),
    };
    const definition: MountainDefinition = {
      id: 'dream-test',
      name: 'Dream bundle regression',
      spawnPoints: [
        { id: 'spawn-summit-plaza', position: { x: 0, y: 12, z: 0 }, yawDeg: 0 },
      ],
      pistes: [],
      lifts: [],
      regions: [],
      signs: [],
    };
    vi.mocked(extractMeshTerrain).mockReturnValue(meshTerrain);
    // Call-through spy: exercise the real spatial index, not a canned height.
    const indexedHeightAt = vi.spyOn(TerrainHeightQuery.prototype, 'heightAt');
    const fullRaycast = vi.spyOn(THREE.Raycaster.prototype, 'intersectObject');

    try {
      const bundle = await buildDreamBundle({
        terrain: Promise.resolve({ scene: new THREE.Group(), definition }),
        library: Promise.resolve(new THREE.Group()),
      });
      const samples = [
        { x: 2, z: 2, y: 17 }, // first triangle
        { x: 6, z: 6, y: 37 }, // second triangle
        { x: 4, z: 4, y: 24 }, // shared edge
        { x: 0, z: 0, y: 10 }, // vertex
        { x: 9, z: 9, y: Number.NaN }, // occupied bucket, outside mesh
        { x: 100, z: 100, y: Number.NaN }, // empty bucket
      ];
      const addMeshMountainWorld = vi.fn<Renderer['addMeshMountainWorld']>((terrain) => {
        // Query during attach, just as renderer sign/lift seating does.
        expect(terrain.groundYAt).not.toBe(originalGroundYAt);
        for (const { x, z, y } of samples) {
          const actual = terrain.groundYAt(x, z);
          if (Number.isNaN(y)) expect(actual).toBeNaN();
          else expect(actual).toBeCloseTo(y, 8);
        }
      });
      const renderer = {
        addMeshMountainWorld,
        addObject: vi.fn(),
        setFogRange: vi.fn(),
      };
      const chairCountOf = vi.fn(() => 0);
      bundle.attach(renderer as unknown as Renderer, chairCountOf);

      expect(addMeshMountainWorld).toHaveBeenCalledExactlyOnceWith(
        meshTerrain,
        definition,
        chairCountOf,
      );
      expect(indexedHeightAt.mock.calls).toEqual(samples.map(({ x, z }) => [x, z]));
      expect(originalGroundYAt).not.toHaveBeenCalled();
      expect(fullRaycast).not.toHaveBeenCalled();

      const physics = new StubPhysicsWorld();
      bundle.worldSetup(physics);
      expect(physics.trimesh).toBe(collider);
      expect(meshTerrain.collider.positions).toBe(positions);
      expect(meshTerrain.collider.indices).toBe(indices);
      expect(mesh.geometry.getAttribute('position').array).toBe(positions);
      expect(mesh.geometry.getIndex()!.array).toBe(indices);
      expect(Array.from(positions)).toEqual([0, 10, 0, 0, 30, 8, 8, 18, 0, 8, 50, 8]);
      expect(Array.from(indices)).toEqual([0, 1, 2, 2, 1, 3]);
    } finally {
      geometry.dispose();
      material.dispose();
    }
  });
});
