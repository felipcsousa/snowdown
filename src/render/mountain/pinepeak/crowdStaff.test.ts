import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { CrowdRig } from './crowdFigure';
import { IDLE_CLIPS, idlesOf } from './crowdIdle';
import { STAFF_MESH, StaffRig } from './crowdStaff';
import type { StaffLook } from './pinepeakNodes';

const LOOKS = Object.keys(STAFF_MESH) as StaffLook[];
const GESTURES = ['wave', 'cheer', 'clap'];

let rider: THREE.Object3D;
let staff: THREE.Object3D;

async function load(file: string): Promise<THREE.Object3D> {
  const bytes = await readFile(
    new URL(`../../../../public/assets/characters/${file}`, import.meta.url),
  );
  const loader = new GLTFLoader();
  // Skeletons and clips do not depend on decoding image pixels.
  loader.register(() => ({ name: 'test-textures', loadTexture: async () => new THREE.Texture() }));
  const gltf = await loader.parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    '',
  );
  gltf.scene.animations = gltf.animations;
  return gltf.scene;
}

const skinned = (root: THREE.Object3D): THREE.SkinnedMesh[] => {
  const found: THREE.SkinnedMesh[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh) found.push(o);
  });
  return found;
};
const triangles = (mesh: THREE.Mesh): number =>
  (mesh.geometry.index?.count ?? mesh.geometry.attributes.position!.count) / 3;

beforeAll(async () => {
  rider = await load('explorer-rigged.glb');
  staff = await load('staff.glb');
});

describe('the staff', () => {
  it('ships a character for every member, each more detailed than the crowd', () => {
    const crowd = triangles(skinned(rider)[0]!);
    const meshes = skinned(staff);
    for (const look of LOOKS) {
      const mesh = meshes.find((m) => m.name === STAFF_MESH[look]);
      expect(mesh, look).toBeDefined();
      expect(triangles(mesh!)).toBeGreaterThan(crowd * 1.5);
    }
  });

  it('stands on the rider’s skeleton, so the rider’s clips drive it', () => {
    const bones = new Set(skinned(rider)[0]!.skeleton.bones.map((bone) => bone.name));
    for (const mesh of skinned(staff)) {
      const own = mesh.skeleton.bones.map((bone) => bone.name);
      expect(own.length).toBeGreaterThan(20);
      for (const name of own) expect(bones.has(name), `${mesh.name} ${name}`).toBe(true);
    }
  });

  it('the rider’s GLB carries every idle and gesture the staff play', () => {
    const shipped = new Set(rider.animations.map((clip) => clip.name));
    for (const clip of [...IDLE_CLIPS, ...GESTURES]) expect(shipped.has(clip), clip).toBe(true);
  });

  it('a figure keeps its own character and moves when a clip plays', () => {
    const crowd = new CrowdRig(rider, [...IDLE_CLIPS], GESTURES);
    const rig = new StaffRig(staff, crowd, [...IDLE_CLIPS, ...GESTURES]);
    for (const look of LOOKS) {
      expect(rig.has(look)).toBe(true);
      const figure = rig.figure(idlesOf('teach'), look, 3);
      expect(skinned(figure.body).map((mesh) => mesh.name)).toEqual([STAFF_MESH[look]]);
      // Same size and footing as everyone else.
      expect(figure.body.scale.x).toBeCloseTo(crowd.bodyLocal.getMaxScaleOnAxis(), 5);
      const hand = figure.body.getObjectByName('R_Hand')!;
      const at = (): THREE.Vector3 => {
        figure.root.updateMatrixWorld(true);
        return hand.getWorldPosition(new THREE.Vector3());
      };
      figure.see(5);
      figure.snapTo('stand');
      figure.animate(1 / 60, 0, 4, 0);
      const standing = at();
      figure.snapTo('teach_beckon');
      figure.scrub('teach_beckon', 0.3);
      figure.animate(1 / 60, 1, 4, 0);
      expect(at().distanceTo(standing)).toBeGreaterThan(0.2);
    }
    rig.dispose();
    crowd.dispose();
  });
});
