import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { applyAssetSurface } from './assetSurfaces';
import * as THREE from 'three';
import type { PropPlacement } from './mountainLanguage';

/** Authored alpine timing cabin, dimensions shared with the obstacle bake. */
export const CABIN_SIZE = { width: 2.2, depth: 1.8, height: 2.3 };
export function buildTimingCabins(
  plan: readonly PropPlacement[],
  heightAt: (x: number, z: number) => number,
) {
  const group = new THREE.Group();
  group.name = 'pinepeak-timber-cabins';
  const wood = new THREE.MeshStandardMaterial({ color: 0x77513c, roughness: 0.87 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x343e44, roughness: 0.65 });
  const snow = new THREE.MeshStandardMaterial({ color: 0xeaf2f6, roughness: 0.95 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x547c89,
    metalness: 0.25,
    roughness: 0.2,
  });
  const signal = new THREE.MeshStandardMaterial({ color: 0xdf6239, roughness: 0.65 });
  applyAssetSurface(wood, 'wood', 0.8);
  applyAssetSurface(trim, 'metal', 2);
  applyAssetSurface(signal, 'metal', 2);
  const geometries: THREE.BufferGeometry[] = [];
  for (const p of plan.filter((p) => p.kind === 'timingHut')) {
    const cabin = new THREE.Group();
    cabin.position.set(p.x, heightAt(p.x, p.z) + (p.lift ?? 0), p.z);
    cabin.rotation.y = p.yaw;
    cabin.scale.setScalar(p.scale ?? 1);
    group.add(cabin);
    const box = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      material: THREE.Material,
      roll = 0,
    ) => {
      const geometry = new RoundedBoxGeometry(w, h, d, 1, Math.min(0.025, w / 5, h / 5, d / 5));
      geometries.push(geometry);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.rotation.z = roll;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      cabin.add(mesh);
    };
    box(2.2, 2.3, 1.8, 0, 1.15, 0, wood);
    box(2.34, 0.18, 1.94, 0, 0.09, 0, trim);
    for (let i = 1; i < 15; i++) {
      box(2.21, 0.018, 1.81, 0, i * 0.15, 0, trim);
    }
    for (const x of [-1.04, 1.04]) box(0.12, 2.3, 1.87, x, 1.15, 0, wood);
    // Continuous roof planes, overhanging eaves and a substantial snow layer.
    for (const side of [-1, 1]) {
      box(1.5, 0.12, 2.24, side * 0.62, 2.54, 0, trim, -side * 0.45);
      box(1.52, 0.14, 2.27, side * 0.62, 2.66, 0, snow, -side * 0.45);
    }
    box(1.65, 0.88, 0.1, 0, 1.48, 0.93, trim);
    box(1.43, 0.67, 0.025, 0, 1.48, 0.99, glass);
    box(0.045, 0.73, 0.035, 0, 1.48, 1.01, wood);
    box(1.78, 0.09, 0.23, 0, 1.02, 0.98, wood);
    box(0.62, 1.87, 0.055, -1.13, 1.02, 0.14, trim);
    box(0.08, 0.045, 0.17, -1.18, 1.03, 0.35, signal);
    box(0.33, 0.45, 0.08, 0.86, 0.58, 0.95, signal);
    box(0.11, 0.9, 0.11, 0.82, 2.94, -0.46, trim);
  }
  return {
    group,
    dispose() {
      geometries.forEach((g) => g.dispose());
      [wood, trim, snow, glass, signal].forEach((m) => m.dispose());
      group.removeFromParent();
    },
  };
}
