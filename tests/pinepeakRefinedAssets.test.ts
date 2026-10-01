import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as THREE from 'three';
import {
  extractPinePeakLibrary,
  meshTemplate,
} from '../src/render/mountain/pinepeak/pinepeakLibrary';
import { SNOWGUN_KINDS, SNOWGUN_BOX } from '../src/render/mountain/pinepeak/pinepeakSnowguns';
import { rockVariants, fracturedNearRock } from '../src/render/mountain/pinepeak/pinepeakRocks';

async function load(name: string) {
  const data = await readFile(new URL(`../public/assets/pinepeak/${name}.glb`, import.meta.url));
  return new Promise<THREE.Group>((resolve, reject) =>
    new GLTFLoader().parse(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      '',
      (g) => resolve(g.scene),
      reject,
    ),
  );
}
function disposeSource(root: THREE.Object3D) {
  root.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      node.geometry.dispose();
      for (const m of Array.isArray(node.material) ? node.material : [node.material]) m.dispose();
    }
  });
}
it('loads the refined GLBs through the shipping extraction contract', async () => {
  const root = await load('pinepeak-library');
  const ambient = await load('ambient-props');
  const library = extractPinePeakLibrary(root, null, ambient);
  try {
    expect(library.pines.map((p) => p.getAttribute('position').count / 3)).toEqual([984, 972]);
    expect(library.pineMid!.getAttribute('position').count / 3).toBe(72);
    expect(library.pineFar.getAttribute('position').count / 3).toBe(10);
    expect(library.station).not.toBeNull();
    expect(library.snowcat).not.toBeNull();
    expect(library.buildings.size).toBe(6);
    for (const animal of ['fox', 'ibex'] as const) {
      const geometry = library.ambient![animal]!;
      expect(geometry.getAttribute('position').count / 3).toBeGreaterThan(2000);
      expect(geometry.getAttribute('color').itemSize).toBe(3);
    }
    for (const kind of SNOWGUN_KINDS) {
      const source = await load(`${kind}_gun`);
      const template = meshTemplate(source, `${kind.toUpperCase()}_GUN`);
      template.geometry.computeBoundingBox();
      const size = template.geometry.boundingBox!.getSize(new THREE.Vector3());
      expect(size.y).toBeCloseTo(SNOWGUN_BOX[kind].height, 0);
      expect(size.x).toBeLessThan(SNOWGUN_BOX[kind].width + 0.2);
      expect(size.z).toBeLessThan(SNOWGUN_BOX[kind].depth + 0.3);
      template.geometry.dispose();
      template.materials.forEach((m) => m.dispose());
      disposeSource(source);
    }
  } finally {
    library.dispose();
    disposeSource(root);
    disposeSource(ambient);
  }
});
it('adds near-rock relief without changing the base silhouette or seating vertices', () => {
  const base = rockVariants()[0]!;
  const near = fracturedNearRock(base);
  expect(near.getAttribute('position').count).toBe(base.getAttribute('position').count * 3);
  const p = near.getAttribute('position'),
    original = base.getAttribute('position');
  for (let i = 0; i < original.count; i += 3) {
    for (let axis = 0; axis < 3; axis++)
      expect(p.array[i * 9 + axis]).toBe(original.array[i * 3 + axis]);
  }
  near.dispose();
});

it('preserves summit face dimensions and limits the authored furniture triangle budget', async () => {
  const { extractParkLibrary } = await import('../src/render/mountain/pinepeak/parkLibrary');
  const root = await load('park-library');
  const library = extractParkLibrary(root);
  try {
    expect(library.startBoard.faceSize!.w).toBeCloseTo(3.4);
    expect(library.startBoard.faceSize!.h).toBeCloseTo(2.2);
    expect(library.startGate.faceSize!.w).toBeCloseTo(9.2);
    expect(library.startGate.faceSize!.h).toBeCloseTo(1.2);
    expect(library.finishArch.faceSize!.w).toBeCloseTo(8);
    expect(library.finishArch.faceSize!.h).toBeCloseTo(1.6);
    for (const template of [library.startBoard, library.startGate, library.finishArch]) {
      const geometry = template.frame.geometry;
      const triangles = (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;
      expect(triangles).toBeLessThan(6500);
      geometry.computeBoundingBox();
      expect(geometry.boundingBox!.getSize(new THREE.Vector3()).z).toBeGreaterThan(0.5);
      expect(template.face!.getAttribute('uv').count).toBeGreaterThan(0);
    }
  } finally {
    library.dispose();
    disposeSource(root);
  }
});
