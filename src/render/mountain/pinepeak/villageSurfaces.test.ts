import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildVillage, villageBuildings } from './pinepeakVillage';
import { surfaceCoordinates, createSurfaceAtlas } from './villageSurfaces';

describe('village surface atlas', () => {
  it('ships one small deterministic atlas with distinct relief per surface', () => {
    const a = createSurfaceAtlas(),
      b = createSurfaceAtlas();
    expect(a.image.width).toBe(2048);
    expect(a.image.height).toBe(512);
    expect(a.image.data).toEqual(b.image.data);
    const data = a.image.data as Uint8Array;
    const values = (tile: number) =>
      new Set(
        Array.from(
          { length: 512 * 512 },
          (_, i) => data[(Math.floor(i / 512) * 2048 + tile * 512 + (i % 512)) * 4 + 3],
        ),
      );
    expect(values(0).size).toBeGreaterThan(values(3).size);
    expect(values(1).has(Math.round(0.18 * 255))).toBe(true);
    a.dispose();
    b.dispose();
  });
  it('merges authored buildings with the lodge and chapel without adding surface attributes to glass', () => {
    const buildings = villageBuildings(
      () => 0,
      () => false,
    );
    const wood = new THREE.BoxGeometry(10, 6, 8).toNonIndexed();
    const glass = new THREE.BoxGeometry(1, 1, 0.1).toNonIndexed();
    const result = buildVillage(
      buildings,
      new Map([
        [
          'CHALET',
          [
            { geometry: wood, material: 'V_WOOD', color: new THREE.Color(0x8c5a35) },
            { geometry: glass, material: 'V_GLASS', color: new THREE.Color(0xffffff) },
          ],
        ],
      ]),
    );
    // The village batches per region: each group holds the region's body
    // mesh and, when it has lit windows, the panes mesh after it.
    const bodies: THREE.Mesh[] = [];
    const panes: THREE.Mesh[] = [];
    for (const child of result.group.children) {
      const meshes = (child as THREE.Group).children as THREE.Mesh[];
      bodies.push(meshes[0]!);
      if (meshes[1]) panes.push(meshes[1]);
    }
    expect(bodies.length).toBeGreaterThan(1);
    for (const body of bodies) {
      expect(body.geometry.getAttribute('surfaceKind').count).toBe(
        body.geometry.getAttribute('position').count,
      );
    }
    expect(panes.length).toBeGreaterThan(0);
    for (const pane of panes) {
      expect(pane.geometry.getAttribute('position').count).toBeGreaterThan(0);
      expect(pane.geometry.getAttribute('surfaceKind')).toBeUndefined();
    }
    result.dispose();
    wood.dispose();
    glass.dispose();
  });
  it('retains authored UVs when the building is rotated into the village', () => {
    const g = new THREE.BoxGeometry(10, 6, 8).toNonIndexed();
    surfaceCoordinates(g, 'V_WOOD');
    const original = g.getAttribute('uv').array.slice();
    g.rotateY(Math.PI / 3).translate(40, 2, -950);
    expect(g.getAttribute('uv').array).toEqual(original);
    expect(g.getAttribute('surfaceKind').getX(0)).toBe(1);
    expect(g.getAttribute('uv').count).toBe(g.getAttribute('position').count);
    g.dispose();
  });
});
