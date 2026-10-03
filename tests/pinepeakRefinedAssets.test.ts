import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as THREE from 'three';
import {
  extractPinePeakLibrary,
  meshTemplate,
} from '../src/render/mountain/pinepeak/pinepeakLibrary';
import {
  VILLAGE_MODEL_SIZE,
  type VillageModel,
} from '../src/render/mountain/pinepeak/villageCollisionTemplates';
import { PRIORITY_LANE } from '../src/simulation/mountain/pinepeak/pinepeakLayout';
import { SNOWGUN_KINDS, SNOWGUN_BOX } from '../src/render/mountain/pinepeak/pinepeakSnowguns';
import { rockVariants, fracturedNearRock } from '../src/render/mountain/pinepeak/pinepeakRocks';

async function load(name: string) {
  const data = await readFile(new URL(`../public/assets/pinepeak/${name}.glb`, import.meta.url));
  const loader = new GLTFLoader();
  // Geometry and layout do not depend on decoding image pixels.
  loader.register(() => ({ name: 'test-textures', loadTexture: async () => new THREE.Texture() }));
  return new Promise<THREE.Group>((resolve, reject) =>
    loader.parse(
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
it('the forest wears the generated conifers, each with its own distance versions', async () => {
  const root = await load('pinepeak-library');
  const pines = await load('pines');
  const library = extractPinePeakLibrary(root, null, null, pines);
  try {
    const tris = (g: THREE.BufferGeometry): number => g.getAttribute('position').count / 3;
    // Fir, then spruce (least to most snow): inside the budget of the pines
    // they replace, and lighter at every step down.
    expect(library.pines).toHaveLength(2);
    for (const pine of library.pines) expect(tris(pine)).toBeLessThanOrEqual(984);
    expect(library.pineLite).toHaveLength(2);
    for (const lite of library.pineLite!) expect(tris(lite)).toBeLessThanOrEqual(400);
    expect(library.pineMid).toHaveLength(2);
    for (const mid of library.pineMid) expect(tris(mid)).toBeLessThanOrEqual(100);
    expect(tris(library.pineFar)).toBeLessThanOrEqual(10);
    // Vertex colours only, as float RGB: one material draws the whole forest.
    for (const g of [...library.pines, ...library.pineLite!, ...library.pineMid, library.pineFar]) {
      expect(g.getAttribute('color').itemSize).toBe(3);
      expect(g.getAttribute('uv')).toBeUndefined();
      g.computeBoundingBox();
      expect(g.boundingBox!.min.y).toBeGreaterThan(-0.5);
    }
    // Every version of a tree stands as tall as the tree.
    library.pines.forEach((pine, i) => {
      pine.computeBoundingBox();
      for (const other of [library.pineLite![i]!, library.pineMid[i]!]) {
        other.computeBoundingBox();
        expect(other.boundingBox!.max.y).toBeCloseTo(pine.boundingBox!.max.y, 0);
      }
    });
  } finally {
    library.dispose();
    disposeSource(root);
    disposeSource(pines);
  }
});

it('the village wears the generated buildings, all of them on one atlas', async () => {
  const root = await load('pinepeak-library');
  const buildings = await load('buildings');
  const library = extractPinePeakLibrary(root, null, null, null, buildings);
  try {
    const models = library.villageModels!;
    const names = Object.keys(VILLAGE_MODEL_SIZE) as VillageModel[];
    expect([...models.geometries.keys()].sort()).toEqual([...names].sort());
    expect(models.glow).not.toBeNull();
    let triangles = 0;
    for (const name of names) {
      const g = models.geometries.get(name)!;
      triangles += g.index!.count / 3;
      // Shaded flat from the surface: shared vertices, no normals to ship.
      expect(g.getAttribute('normal')).toBeUndefined();
      // Painted from the atlas, never wrapping out of it…
      const uv = g.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) {
        expect(uv.getX(i)).toBeGreaterThanOrEqual(0);
        expect(uv.getX(i)).toBeLessThanOrEqual(1);
      }
      // …and stands on the snow, as tall and as wide as the layout assumes.
      g.computeBoundingBox();
      const size = VILLAGE_MODEL_SIZE[name];
      expect(g.boundingBox!.min.y).toBeCloseTo(0, 1);
      expect(g.boundingBox!.max.y).toBeCloseTo(size.height, 1);
      expect(g.boundingBox!.max.x - g.boundingBox!.min.x).toBeGreaterThanOrEqual(size.width - 0.2);
    }
    // The six types and the two landmarks, on the budget of the art they replace.
    expect(triangles).toBeLessThan(95_000);
  } finally {
    library.dispose();
    disposeSource(root);
    disposeSource(buildings);
  }
});

it('loads the refined GLBs through the shipping extraction contract', async () => {
  const root = await load('pinepeak-library');
  const ambient = await load('ambient-props');
  const library = extractPinePeakLibrary(root, null, ambient);
  try {
    expect(library.pines.map((p) => p.getAttribute('position').count / 3)).toEqual([984, 972]);
    expect(library.pineMid.map((p) => p.getAttribute('position').count / 3)).toEqual([72]);
    expect(library.pineLite).toBeNull();
    expect(library.pineFar.getAttribute('position').count / 3).toBe(10);
    expect(library.station).not.toBeNull();
    // The base station's pen is opened for the player's side gate: its outer
    // fence run is cut from the model and a portal stands in the gap. The
    // top station has no pen and no gate.
    const { base, top } = library.station!;
    expect(base.gate?.geometries.length).toBe(2);
    expect(top.gate).toBeNull();
    const { x, y0, y1 } = PRIORITY_LANE.gate;
    const position = base.body.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      // Nothing of the model is left standing in the gateway (template y is
      // −z in glTF axes), from the snow to head height.
      const inGateway =
        Math.abs(position.getX(i) - x) < 0.2 &&
        -position.getZ(i) > y0 + 0.2 &&
        -position.getZ(i) < y1 - 0.2 &&
        position.getY(i) > 0.3 &&
        position.getY(i) < 2;
      expect(inGateway, `vertex ${i} in the gateway`).toBe(false);
    }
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

it('the race furniture is the generated set: gate and arch keep a banner to write on', async () => {
  const root = await load('park-library');
  const generated = await load('park-props');
  const { extractParkLibrary } = await import('../src/render/mountain/pinepeak/parkLibrary');
  const { addLanguageColliders } =
    await import('../src/render/mountain/pinepeak/pinepeakLanguageColliders');
  const { ObstacleColliderBuilder } =
    await import('../src/render/mountain/pinepeak/pinepeakColliders');
  const { CABIN_SIZE } = await import('../src/render/mountain/pinepeak/pinepeakCabins');
  const park = extractParkLibrary(root, generated);
  try {
    const tris = (g: THREE.BufferGeometry): number => g.getAttribute('position').count / 3;
    for (const [kind, template, budget] of [
      ['startGate', park.startGate, 4600],
      ['finishArch', park.finishArch, 3300],
    ] as const) {
      const frame = template.frame.geometry;
      // One vertex-coloured material draws the whole frame.
      expect(template.frame.materials, kind).toHaveLength(1);
      expect(frame.getAttribute('color').itemSize, kind).toBe(3);
      expect(tris(frame), kind).toBeLessThanOrEqual(budget);
      frame.computeBoundingBox();
      const box = frame.boundingBox!;
      expect(box.min.y, kind).toBeCloseTo(0, 1);
      // The banner the game writes on: in front of the frame's own banner,
      // inside the frame, high enough to ride under.
      expect(template.face, kind).not.toBeNull();
      expect(template.face!.getAttribute('uv'), kind).toBeDefined();
      const face = template.face!.boundingBox!;
      expect(face.min.y, kind).toBeGreaterThan(4.5);
      expect(face.min.x, kind).toBeGreaterThan(box.min.x);
      expect(face.max.x, kind).toBeLessThan(box.max.x);
      expect(template.faceSize!.w / template.faceSize!.h, kind).toBeGreaterThan(3.5);
      // What is solid is what shows: the colliders stay inside the frame's
      // footprint (a little slack for a box round a leaning tower) and leave
      // the passage under the banner open.
      const builder = new ObstacleColliderBuilder();
      addLanguageColliders(builder, [{ kind, x: 0, z: 0, yaw: 0 }], () => 0);
      const { positions } = builder.build();
      for (let i = 0; i < positions.length; i += 3) {
        const [x, y, z] = [positions[i]!, positions[i + 1]!, positions[i + 2]!];
        expect(Math.abs(x), kind).toBeLessThan(box.max.x + 0.3);
        expect(Math.abs(z), kind).toBeLessThan(box.max.z + 0.3);
        expect(y, kind).toBeLessThan(box.max.y + 0.3);
        if (y < 4.5) expect(Math.abs(x), kind).toBeGreaterThan(5);
      }
    }
    // The timing cabin: its walls are the collider's box, its eaves hang over.
    const cabin = park.timingCabin!;
    expect(cabin).not.toBeNull();
    expect(tris(cabin)).toBeLessThanOrEqual(2700);
    cabin.computeBoundingBox();
    const size = cabin.boundingBox!.getSize(new THREE.Vector3());
    expect(size.x).toBeGreaterThan(CABIN_SIZE.width);
    expect(size.x).toBeLessThan(CABIN_SIZE.width + 1);
    expect(size.z).toBeGreaterThan(CABIN_SIZE.depth);
    expect(size.z).toBeLessThan(CABIN_SIZE.depth + 0.6);
    expect(size.y).toBeGreaterThan(CABIN_SIZE.height);
    expect(cabin.boundingBox!.min.y).toBeCloseTo(0, 1);
  } finally {
    park.dispose();
    disposeSource(root);
    disposeSource(generated);
  }
});

it("the crowd's looks ride the rider's skeleton, one mesh per look", async () => {
  const read = async (name: string) => {
    const data = await readFile(
      new URL(`../public/assets/characters/${name}.glb`, import.meta.url),
    );
    const loader = new GLTFLoader();
    loader.register(() => ({
      name: 'test-textures',
      loadTexture: async () => new THREE.Texture(),
    }));
    return new Promise<THREE.Group>((resolve, reject) =>
      loader.parse(
        data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
        '',
        (g) => resolve(g.scene),
        reject,
      ),
    );
  };
  const { LOOK_BY_JACKET, JACKETS } = await import('../src/render/mountain/pinepeak/crowdFigure');
  const rider = await read('explorer-rigged');
  const crowd = await read('crowd');
  const skinned = (root: THREE.Object3D): THREE.SkinnedMesh[] => {
    const out: THREE.SkinnedMesh[] = [];
    root.traverse((o) => {
      if (o instanceof THREE.SkinnedMesh) out.push(o);
    });
    return out;
  };
  const riderBones = skinned(rider)[0]!
    .skeleton.bones.map((b) => b.name)
    .sort();
  const looks = skinned(crowd);
  // Every look the crowd casts is in the GLB, for a jacket that exists…
  for (const [jacket, name] of Object.entries(LOOK_BY_JACKET)) {
    expect(Number(jacket)).toBeLessThan(JACKETS.length);
    expect(looks.map((m) => m.name)).toContain(name);
  }
  for (const look of looks) {
    // …bound to the rider's own bones (it plays the rider's clips), at about
    // the rider's triangle count: dozens of them are on screen at once.
    expect(look.skeleton.bones.map((b) => b.name).sort(), look.name).toEqual(riderBones);
    expect(look.geometry.index!.count / 3, look.name).toBeLessThanOrEqual(12500);
  }
  disposeSource(rider);
  disposeSource(crowd);
});

it('the lift chair is the split one: front open, the restraint bar a mesh of its own', async () => {
  const root = await load('pinepeak-library');
  const chair = await load('lift-chair');
  const library = extractPinePeakLibrary(root, null, null, null, null, chair);
  const old = extractPinePeakLibrary(await load('pinepeak-library'));
  expect(old.chairBar).toBeNull();
  expect(library.chairBar).not.toBeNull();
  const box = (g: THREE.BufferGeometry) => {
    g.computeBoundingBox();
    return g.boundingBox!;
  };
  // Nothing of the fixed chair stands in front of the riders' knees any more
  // (the chair faces −Z; the old loop's front tube ran at z ≈ −0.58)…
  expect(box(library.chair.geometry).min.z).toBeGreaterThan(-0.48);
  expect(box(old.chair.geometry).min.z).toBeLessThan(-0.55);
  // …the bar carries the lap bar and the foot plates, and reaches back up to
  // its hinge above the backrest (CHAIR_BAR_PIVOT in pinepeakLifts.ts).
  const bar = box(library.chairBar!.geometry);
  expect(bar.min.y).toBeLessThan(-0.38);
  expect(bar.max.y).toBeCloseTo(1.3, 1);
  expect(bar.max.z).toBeCloseTo(0.42, 1);
  // A whole lift of them is drawn: the pair stays near the old chair's cost.
  const tris = (g: THREE.BufferGeometry) => g.getAttribute('position').count / 3;
  expect(tris(library.chair.geometry) + tris(library.chairBar!.geometry)).toBeLessThan(
    tris(old.chair.geometry) * 1.25,
  );
  library.dispose();
  old.dispose();
  disposeSource(root);
  disposeSource(chair);
});
