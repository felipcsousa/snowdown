import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { smoothGroomedTerrain } from '../src/render/mountain/groomTerrain';
import { loadElColoradoContent } from './helpers/elColorado';
import { RapierPhysicsAdapter } from '../src/physics/RapierPhysicsAdapter';
import { GRAVITY } from '../src/simulation/config';

function grid(noise: boolean): { positions: Float32Array; indices: Uint32Array } {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let z = 0; z < 25; z++) {
    for (let x = 0; x < 25; x++) {
      positions.push(
        x * 4,
        100 + x * 0.8 - z * 1.2 + (noise ? ((x + z) % 2 ? 0.5 : -0.5) : 0),
        z * 4,
      );
      if (x < 24 && z < 24) {
        const a = z * 25 + x;
        indices.push(a, a + 25, a + 1, a + 1, a + 25, a + 26);
      }
    }
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

function variance(values: number[]): number {
  const mean = values.reduce((sum, x) => sum + x, 0) / values.length;
  return values.reduce((sum, x) => sum + (x - mean) ** 2, 0) / values.length;
}

/** Five 1 m samples: remove the local best-fit grade before measuring height. */
function roughness(heights: number[]): { heightVarianceM2: number; gradeVariance: number } {
  let heightVariance = 0;
  let gradeVariance = 0;
  for (let i = 0; i <= heights.length - 5; i++) {
    const h = heights.slice(i, i + 5);
    const slope = h.reduce((sum, y, k) => sum + (k - 2) * y, 0) / 10;
    heightVariance += variance(h.map((y, k) => y - slope * (k - 2)));
    gradeVariance += variance(h.slice(1).map((y, k) => y - h[k]!));
  }
  return {
    heightVarianceM2: heightVariance / (heights.length - 4),
    gradeVariance: gradeVariance / (heights.length - 4),
  };
}

describe('Runtime groom geometry', () => {
  it('preserves planar grade, XZ, boundaries and ungroomed terrain', () => {
    const { positions, indices } = grid(false);
    const original = positions.slice();
    smoothGroomedTerrain(positions, indices, new Float32Array(625).fill(1));
    for (let i = 0; i < positions.length; i++) expect(positions[i]).toBeCloseTo(original[i]!, 4);
    const noisy = grid(true);
    const before = noisy.positions.slice();
    smoothGroomedTerrain(noisy.positions, noisy.indices, new Float32Array(625));
    expect(noisy.positions).toEqual(before);
  });

  it('removes short-wave detail without moving the edge or off-piste vertices', () => {
    const { positions, indices } = grid(true);
    const original = positions.slice();
    const mask = new Float32Array(625);
    for (let z = 0; z < 25; z++) for (let x = 0; x < 25; x++) mask[z * 25 + x] = x < 8 ? 1 : 0;
    const blend = smoothGroomedTerrain(positions, indices, mask);
    const plane = grid(false).positions;
    expect(
      Math.abs(positions[12 * 25 * 3 + 4 * 3 + 1]! - plane[12 * 25 * 3 + 4 * 3 + 1]!),
    ).toBeLessThan(0.05);
    expect(blend[12 * 25 + 9]).toBeGreaterThan(0);
    expect(blend[12 * 25 + 9]).toBeLessThan(1);
    for (let i = 0; i < 625; i++) {
      expect(positions[i * 3]).toBe(original[i * 3]);
      expect(positions[i * 3 + 2]).toBe(original[i * 3 + 2]);
      if (blend[i] === 0) expect(positions[i * 3 + 1]).toBe(original[i * 3 + 1]);
    }
  });

  it(
    'piste-04: reduces 4 m local roughness and shares the rendered/collision surface',
    { timeout: 180000 },
    async () => {
      const { terrain, definition } = await loadElColoradoContent();
      const file = readFileSync(
        new URL('../public/assets/mountains/el-colorado/terrain.glb', import.meta.url),
      );
      const gltf = await new GLTFLoader().parseAsync(
        file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
        '',
      );
      const raw = gltf.scene.getObjectByName('TERRAIN_GAME') as THREE.Mesh;
      raw.updateWorldMatrix(true, false);
      const original = raw.geometry.clone().applyMatrix4(raw.matrixWorld);
      const originalMesh = new THREE.Mesh(original, new THREE.MeshBasicMaterial());
      const rawPositions = original.getAttribute('position');
      const afterPositions = terrain.mesh.geometry.getAttribute('position');
      expect(afterPositions.array).toBe(terrain.collider.positions);
      expect(terrain.mesh.geometry.index!.array).toBe(terrain.collider.indices);
      let maxDeltaM = 0;
      for (let i = 0; i < rawPositions.count; i++) {
        expect(afterPositions.getX(i)).toBe(rawPositions.getX(i));
        expect(afterPositions.getZ(i)).toBe(rawPositions.getZ(i));
        const delta = Math.abs(afterPositions.getY(i) - rawPositions.getY(i));
        maxDeltaM = Math.max(maxDeltaM, delta);
        if (terrain.mesh.geometry.getAttribute('groomBlend').getX(i) === 0) {
          expect(afterPositions.getY(i)).toBe(rawPositions.getY(i));
        }
      }
      const piste = definition.pistes.find((p) => p.id === 'piste-04')!;
      const points: THREE.Vector3[] = [];
      let carried = 0;
      for (let i = 1; i < piste.centerline.length; i++) {
        const a = piste.centerline[i - 1]!;
        const b = piste.centerline[i]!;
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        for (; carried < length; carried += 1) {
          points.push(
            new THREE.Vector3(
              a.x + ((b.x - a.x) * carried) / length,
              2000,
              a.z + ((b.z - a.z) * carried) / length,
            ),
          );
        }
        carried -= length;
      }
      const ray = new THREE.Raycaster();
      const down = new THREE.Vector3(0, -1, 0);
      const before: number[] = [];
      const after: number[] = [];
      const physics = new RapierPhysicsAdapter(GRAVITY);
      await physics.init();
      physics.createTrimeshCollider(terrain.collider);
      physics.step(1 / 60);
      try {
        for (const [i, point] of points.entries()) {
          ray.set(point, down);
          before.push(ray.intersectObject(originalMesh, false)[0]!.point.y);
          after.push(terrain.groundYAt(point.x, point.z));
          if (i % 100 === 0) {
            const hit = physics.raycast(point, down, 3000);
            expect(hit).not.toBeNull();
            expect(2000 - hit!.distance).toBeCloseTo(after[i]!, 2);
          }
        }
        const pre = roughness(before);
        const post = roughness(after);
        console.log('[piste-04 / 1 m sampling / 4 m windows]', {
          samples: points.length,
          before: pre,
          after: post,
          maxTerrainDeltaM: maxDeltaM,
        });
        expect(post.heightVarianceM2).toBeLessThan(pre.heightVarianceM2 * 0.7);
        expect(post.gradeVariance).toBeLessThan(pre.gradeVariance * 0.7);
        // Broad terrain shape stays at its original scale (over 900 m relief).
        expect(maxDeltaM).toBeLessThan(2);
      } finally {
        physics.dispose();
        original.dispose();
        originalMesh.material.dispose();
        gltf.scene.traverse((object) => {
          if (object instanceof THREE.Mesh) {
            object.geometry.dispose();
            for (const material of Array.isArray(object.material)
              ? object.material
              : [object.material])
              material.dispose();
          }
        });
      }
    },
  );
});
