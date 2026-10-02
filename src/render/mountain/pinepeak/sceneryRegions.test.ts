import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SceneryRegions, type SceneryRegion } from './sceneryRegions';
import { buildVillage, type VillageBuilding } from './pinepeakVillage';
import { buildPinePeakTerrain } from './pinepeakTerrainMesh';
import { buildPinePeakMountain } from '../../../simulation/mountain/pinepeak/pinepeakMountain';
import { VILLAGE } from '../../../simulation/mountain/pinepeak/pinepeakLayout';

function cameraAt(x: number, y: number, z: number, lookAt: THREE.Vector3): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 5000);
  camera.position.set(x, y, z);
  camera.lookAt(lookAt);
  camera.updateMatrixWorld();
  return camera;
}

function regionAt(x: number, y: number, z: number, r = 10): SceneryRegion {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(r * 2, r * 2, r * 2));
  mesh.castShadow = true;
  const root = new THREE.Group();
  root.add(mesh);
  return { root, bounds: new THREE.Sphere(new THREE.Vector3(x, y, z), r * 1.5) };
}

describe('SceneryRegions — regional visibility and shadow eligibility', () => {
  it('hides regions outside the frustum, keeps near ones always visible', () => {
    const front = regionAt(0, 0, 0);
    const behind = regionAt(0, 0, 900);
    const near = regionAt(0, 0, 900);
    const regions = new SceneryRegions([front, behind, near]);
    // Looking at the front region from 500 m: behind (400 m back) is out.
    regions.update(cameraAt(0, 0, 500, new THREE.Vector3(0, 0, 0)));
    expect(front.root.visible).toBe(true);
    expect(behind.root.visible).toBe(false);
    // Only the front region is in view (both far ones sit behind the camera).
    expect(regions.stats()).toMatchObject({ total: 3, visible: 1 });
    // Near the camera, everything stays drawable even offscreen: its
    // shadows and contacts reach the player.
    const closeBehind = cameraAt(0, 0, 940, new THREE.Vector3(0, 0, 2000));
    regions.update(closeBehind);
    expect(near.root.visible).toBe(true);
  });

  it('drops shadow casting beyond the shadow volume and restores it on return', () => {
    const region = regionAt(0, 0, 0);
    const mesh = region.root.children[0] as THREE.Mesh;
    const regions = new SceneryRegions([region]);
    regions.update(cameraAt(0, 0, 1000, new THREE.Vector3(0, 0, 0)));
    expect(region.root.visible).toBe(true);
    expect(mesh.castShadow).toBe(false);
    expect(regions.stats().shadowCasters).toBe(0);
    regions.update(cameraAt(0, 0, 200, new THREE.Vector3(0, 0, 0)));
    expect(mesh.castShadow).toBe(true);
    expect(regions.stats().shadowCasters).toBe(1);
  });

  it('never touches regions marked as non-casting (the far ranges)', () => {
    const region = regionAt(0, 0, 0);
    region.castsShadows = false;
    const mesh = region.root.children[0] as THREE.Mesh;
    const regions = new SceneryRegions([region]);
    regions.update(cameraAt(0, 0, 100, new THREE.Vector3(0, 0, 0)));
    expect(mesh.castShadow).toBe(true); // untouched: born true, out of policy
    expect(regions.stats().shadowCasters).toBe(0);
  });
});

/** A procedural chalet standing at (x, z) — enough spec for buildVillage. */
function chaletAt(x: number, z: number): VillageBuilding {
  return {
    spec: { x, z, width: 10, depth: 8, floors: 2, yaw: 0, wood: 0x7b4a2b },
    baseY: 0,
    footprint: { x, z, y: 0, width: 10, depth: 8, height: 8, yaw: 0 },
  };
}

describe('Village regional batching', () => {
  it('merges per sector around the plaza, with the hamlet on its own', () => {
    const deg = (d: number): { x: number; z: number } => ({
      x: VILLAGE.x + Math.cos((d * Math.PI) / 180) * 60,
      z: VILLAGE.z + Math.sin((d * Math.PI) / 180) * 60,
    });
    const ring = [205, 240, 275, 310, 335].map((d) => chaletAt(deg(d).x, deg(d).z));
    const hamlet = chaletAt(-1010, -720);
    const village = buildVillage([...ring, hamlet]);
    // The ring spans several 60° sectors; the hamlet is one more region.
    expect(village.group.children.length).toBeGreaterThanOrEqual(3);
    expect(village.group.children.length).toBeLessThanOrEqual(8);
    // Every building is inside one region's merged bounds.
    const spheres = village.group.children.map(
      (c) => ((c as THREE.Group).children[0] as THREE.Mesh).geometry.boundingSphere!,
    );
    expect(spheres.every((s) => s !== null)).toBe(true);
    for (const b of [...ring, hamlet]) {
      const inside = spheres.some(
        (s) => s.distanceToPoint(new THREE.Vector3(b.spec.x, 0, b.spec.z)) <= 15,
      );
      expect(inside, `building at ${b.spec.x}, ${b.spec.z} in a region`).toBe(true);
    }
    village.dispose();
  });
});

describe('Far range tiling', () => {
  it(
    'splits the far grid into tiles without losing or duplicating triangles',
    { timeout: 60_000 },
    () => {
      const terrain = buildPinePeakTerrain(buildPinePeakMountain().terrain);
      const far = terrain.group.children.find((c) => c.name === 'far-ranges')!;
      const tiles = far.children.filter((c) => c.name.startsWith('far-ranges-'));
      expect(tiles.length).toBe(16);
      let triangles = 0;
      for (const tile of tiles) {
        const geo = (tile as THREE.Mesh).geometry;
        triangles += geo.index ? geo.index.count / 3 : 0;
        expect(geo.boundingSphere).not.toBeNull();
        expect(tile.castShadow).toBe(false);
      }
      // (272-1)^2 cells × 2 triangles — the whole former single mesh.
      expect(triangles).toBe(271 * 271 * 2);
      terrain.dispose();
    },
  );
});
