import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { buildForest, pineVariant } from './pinepeakForest';
import { buildSnowguns } from './pinepeakSnowguns';
import type { MeshTemplate } from './pinepeakLibrary';

describe('streamed mountain visuals', () => {
  it('allocates forest detail progressively, retains silhouettes and does not dispose shared templates', () => {
    const geometry = new THREE.ConeGeometry(3, 9, 6);
    const disposal = vi.spyOn(geometry, 'dispose');
    const forest = buildForest(
      {
        core: [-100, -280, -460, -640].map((z) => ({ x: 0, y: 0, z, scale: 1 })),
        far: [{ x: 2000, y: 0, z: -2000, scale: 1 }],
      },
      { near: [geometry], mid: [geometry], far: geometry },
    );
    expect(forest.stats().resident).toBe(0);
    const camera = new THREE.PerspectiveCamera(80, 1, 0.1, 10000);
    forest.update(camera);
    expect(forest.stats().resident).toBe(2);
    forest.update(camera);
    expect(forest.stats().resident).toBe(4);
    const distant = forest.group.children.filter((c) => c instanceof THREE.InstancedMesh);
    expect(distant.some((c) => c.visible)).toBe(true);
    expect(distant.every((c) => c.material instanceof THREE.MeshLambertMaterial)).toBe(true);
    forest.dispose();
    expect(disposal).not.toHaveBeenCalled();
    disposal.mockRestore();
    geometry.dispose();
  });
  it('keeps the old detailed mesh during an actual near-to-mid forest transition', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const forest = buildForest({ core: [{ x: 0, y: 0, z: -100, scale: 1 }], far: [] });
    try {
      const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 2000);
      forest.update(camera);
      clock.mockReturnValue(1400);
      forest.update(camera);
      const detail = forest.group.children.find((child) => child instanceof THREE.Group)!;
      const meshes = detail.children as THREE.InstancedMesh[];
      // The near band is the full conifer or its decimated twin (a tree this
      // far off is on the twin once the simplifier is up): either is "near".
      const near = (): boolean =>
        (detail.children as THREE.InstancedMesh[]).some(
          (mesh) => mesh.material instanceof THREE.MeshStandardMaterial && mesh.visible,
        );
      const mid = meshes.find((mesh) => mesh.material instanceof THREE.MeshLambertMaterial)!;
      expect(near()).toBe(true);
      expect(mid.visible).toBe(false);
      camera.position.z = 150;
      forest.update(camera);
      expect(near()).toBe(true);
      expect(mid.visible).toBe(false);
      clock.mockReturnValue(1550);
      forest.update(camera);
      expect(near()).toBe(true);
      expect(mid.visible).toBe(true);
      clock.mockReturnValue(1800);
      forest.update(camera);
      expect(near()).toBe(false);
      expect(mid.visible).toBe(true);
    } finally {
      forest.dispose();
      clock.mockRestore();
    }
  });
  it('trades the full conifer for its twin by dissolving, never by a swap', async () => {
    const { simplifierReady } = await import('../../meshSimplify');
    await vi.waitFor(() => expect(simplifierReady()).toBe(true));
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    // One tree 30 m ahead: inside the full-detail ring.
    const forest = buildForest({ core: [{ x: 0, y: 0, z: -30, scale: 1 }], far: [] });
    try {
      const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 2000);
      forest.update(camera);
      clock.mockReturnValue(1500);
      forest.update(camera);
      const detail = forest.group.children.find((child) => child instanceof THREE.Group)!;
      const shown = (): THREE.InstancedMesh[] =>
        (detail.children as THREE.InstancedMesh[]).filter(
          (mesh) => mesh.material instanceof THREE.MeshStandardMaterial && mesh.visible,
        );
      expect(shown()).toHaveLength(1);
      const full = shown()[0]!;
      // Back off past the ring: for a moment both are drawn, each through
      // its own share of the screen door, and then only the twin is left.
      camera.position.z = 60;
      clock.mockReturnValue(1600);
      forest.update(camera);
      clock.mockReturnValue(1700);
      forest.update(camera);
      expect(shown()).toHaveLength(2);
      for (const at of [1900, 2100, 2300]) {
        clock.mockReturnValue(at);
        forest.update(camera);
      }
      expect(shown()).toHaveLength(1);
      expect(shown()[0]).not.toBe(full);
      expect(shown()[0]!.instanceMatrix).toBe(full.instanceMatrix);
    } finally {
      forest.dispose();
      clock.mockRestore();
    }
  });
  it('hangs more snow on the trees higher up the mountain', () => {
    const share = (y: number): number => {
      let laden = 0;
      for (let i = 0; i < 400; i++)
        laden += pineVariant({ x: i * 13.7, y, z: i * 7.3, scale: 1 }, 2);
      return laden / 400;
    };
    // Variants run from the least to the most snow-laden.
    expect(share(60)).toBeGreaterThan(0.1);
    expect(share(60)).toBeLessThan(0.5);
    expect(share(600)).toBeGreaterThan(0.85);
    expect(pineVariant({ x: 1, y: 600, z: 2, scale: 1 }, 1)).toBe(0);
  });
  it('preserves a thinner horizon forest in the low quality preset', () => {
    vi.stubGlobal('window', { location: { hash: '#low' } });
    try {
      const forest = buildForest({
        core: [],
        far: [0, 1, 2, 3, 4, 5].map((i) => ({ x: 2000 + i, y: 0, z: -2000, scale: 1 })),
      });
      const meshes = forest.group.children.filter((c) => c instanceof THREE.InstancedMesh);
      expect(meshes.reduce((count, mesh) => count + mesh.count, 0)).toBe(2);
      expect(meshes.every((mesh) => mesh.visible)).toBe(true);
      forest.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('deduplicates demand loads, preserves proxies and retires only baked gun geometry', async () => {
    const geometry = new THREE.BoxGeometry();
    const material = new THREE.MeshStandardMaterial();
    const template: MeshTemplate = { geometry, materials: [material] };
    const sharedGeometryDispose = vi.spyOn(geometry, 'dispose');
    const sharedMaterialDispose = vi.spyOn(material, 'dispose');
    let resolve!: (value: MeshTemplate) => void;
    const load = vi.fn(
      () =>
        new Promise<MeshTemplate>((done) => {
          resolve = done;
        }),
    );
    const guns = buildSnowguns(
      [-100, -200].map((z) => ({
        kind: 'tower' as const,
        x: 0,
        z,
        yaw: 0,
        baseY: 0,
        pisteId: 'test',
      })),
      {},
      load,
    );
    const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 2000);
    camera.rotation.y = Math.PI;
    guns.update(camera);
    expect(load).not.toHaveBeenCalled();
    camera.rotation.y = 0;
    guns.update(camera);
    guns.update(camera);
    expect(load).toHaveBeenCalledTimes(1);
    expect(guns.stats().resident).toBe(0);
    expect(guns.group.children.every((c) => c.visible)).toBe(true);
    resolve(template);
    await Promise.resolve();
    guns.update(camera);
    expect(guns.stats().resident).toBe(1);
    guns.update(camera);
    expect(guns.stats().resident).toBe(2);
    expect(guns.group.children.slice(0, 2).every((c) => !c.visible)).toBe(true);
    const time = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 6000);
    camera.rotation.y = Math.PI;
    guns.update(camera);
    expect(guns.stats().resident).toBe(0);
    expect(guns.group.children).toHaveLength(2);
    expect(guns.group.children.every((c) => c.visible)).toBe(true);
    guns.dispose();
    expect(sharedGeometryDispose).not.toHaveBeenCalled();
    expect(sharedMaterialDispose).not.toHaveBeenCalled();
    time.mockRestore();
    sharedGeometryDispose.mockRestore();
    sharedMaterialDispose.mockRestore();
    geometry.dispose();
    material.dispose();
  });
});
