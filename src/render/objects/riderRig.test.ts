import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { RIDER_CLIPS } from './riderAnimation';
import { RiderBoneLayer } from './riderBoneLayer';
import type { BodyLayer } from './riderBodyDynamics';
import { SnowboarderAvatar } from './SnowboarderAvatar';

let template: THREE.Object3D;
/** The crowd's rider (which carries the clips) and the player's own mesh. */
const templates: Record<string, THREE.Object3D> = {};
let clips: THREE.AnimationClip[];
let boardTemplate: THREE.Object3D;

beforeAll(async () => {
  const bytes = await readFile(
    new URL('../../../public/assets/characters/explorer-rigged.glb', import.meta.url),
  );
  const loader = new GLTFLoader();
  // Contacts and animation tracks do not depend on decoding image pixels.
  loader.register(() => ({ name: 'test-textures', loadTexture: async () => new THREE.Texture() }));
  const gltf = await loader.parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    '',
  );
  templates['explorer-rigged'] = gltf.scene;
  clips = gltf.animations;
  const heroBytes = await readFile(
    new URL('../../../public/assets/characters/rider-hero.glb', import.meta.url),
  );
  templates['rider-hero'] = (
    await loader.parseAsync(
      heroBytes.buffer.slice(heroBytes.byteOffset, heroBytes.byteOffset + heroBytes.byteLength),
      '',
    )
  ).scene;
  const boardBytes = await readFile(
    new URL('../../../public/assets/characters/snowboard.glb', import.meta.url),
  );
  boardTemplate = (
    await loader.parseAsync(
      boardBytes.buffer.slice(boardBytes.byteOffset, boardBytes.byteOffset + boardBytes.byteLength),
      '',
    )
  ).scene;
});

const offsets: BodyLayer = {
  weight: 1,
  compressM: 0.08,
  hipNoseM: 0.025,
  hipToeM: 0.025,
  fold: 0.2,
  bend: 0.05,
  twist: 0.15,
  headYaw: 0.2,
  headRoll: 0.1,
  headNod: 0.05,
  armFront: 0.1,
  armRear: 0.1,
  armSwing: 0.1,
  boardFlexM: 0,
  boardFlexBias: 0,
  boardTwist: 0,
};

describe.each(['explorer-rigged', 'rider-hero'])('distributed rider rig (%s)', (which) => {
  beforeAll(() => {
    template = templates[which]!;
  });

  it('is skinned to the skeleton the clips were authored on', () => {
    const bones = (root: THREE.Object3D): string[] =>
      (root.getObjectByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh).skeleton.bones
        .map((bone) => bone.name)
        .sort();
    expect(bones(template)).toEqual(bones(templates['explorer-rigged']!));
  });

  it.each(['regular', 'goofy'] as const)(
    'carries the board outside the pants throughout a %s stride',
    (stance) => {
      const avatar = new SnowboarderAvatar();
      avatar.setStance(stance);
      const model = clone(template);
      model.animations = clips;
      avatar.attachSkinnedModel(model);
      avatar.setBoardModel(
        boardTemplate.getObjectByName('BOARD')!,
        boardTemplate.getObjectByName('BINDING')!,
      );
      avatar.setOnFoot(true);
      avatar.setAnimState({
        seated: false,
        onFoot: true,
        condition: 'RIDING',
        conditionSec: 5,
        grounded: true,
        airtimeSec: 0,
        grabbing: false,
        speedMs: 1.2,
        edgeAngleDeg: 0,
        edgePressure: 0,
        brake: 0,
        tuck: 0,
        skatePulse: 0,
      });
      for (let i = 0; i < 180; i++) avatar.updateSkinned(1 / 60);
      const nose = new THREE.Vector3(0, 0, -1).applyQuaternion(avatar.boardGroup.quaternion);
      expect(nose.y).toBeGreaterThan(0.25);
      expect(nose.y).toBeLessThan(0.5);
      const mesh = model.getObjectByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh;
      const indices = mesh.geometry.getAttribute('skinIndex');
      const weights = mesh.geometry.getAttribute('skinWeight');
      const legBones = new Set(
        mesh.skeleton.bones.map((bone, i) => (/^(L|R)_(Thigh|Calf|Foot)/.test(bone.name) ? i : -1)),
      );
      const vertices: number[] = [];
      for (let i = 0; i < indices.count; i++) {
        let influence = 0;
        for (let j = 0; j < 4; j++)
          if (legBones.has(indices.getComponent(i, j))) influence += weights.getComponent(i, j);
        if (influence > 0.5) vertices.push(i);
      }
      expect(vertices.length).toBeGreaterThan(0);
      const point = new THREE.Vector3();
      const box = new THREE.Box3();
      const partBox = new THREE.Box3();
      const relative = new THREE.Matrix4();
      let clearance = Infinity;
      for (let frame = 0; frame < 48; frame++) {
        avatar.updateSkinned(1 / 48);
        avatar.object.updateMatrixWorld(true);
        mesh.skeleton.update();
        // Measure in board space: a world AABB includes empty corners when
        // the nose is raised, falsely counting legs below the deck as hits.
        box.makeEmpty();
        const inverse = avatar.boardGroup.matrixWorld.clone().invert();
        avatar.boardGroup.traverse((node) => {
          if (!(node instanceof THREE.Mesh)) return;
          node.geometry.computeBoundingBox();
          relative.multiplyMatrices(inverse, node.matrixWorld);
          box.union(partBox.copy(node.geometry.boundingBox!).applyMatrix4(relative));
        });
        for (const vertex of vertices) {
          mesh.getVertexPosition(vertex, point).applyMatrix4(mesh.matrixWorld);
          point.applyMatrix4(inverse);
          if (
            point.x < box.min.x ||
            point.x > box.max.x ||
            point.z < box.min.z ||
            point.z > box.max.z
          )
            continue;
          clearance = Math.min(clearance, box.min.y - point.y);
        }
      }
      expect(Number.isFinite(clearance)).toBe(true);
      expect(clearance).toBeGreaterThan(0.015);
      avatar.dispose();
    },
  );

  it('ships every clip required by the runtime state machine', () => {
    for (const name of RIDER_CLIPS) expect(clips.some((clip) => clip.name === name)).toBe(true);
  });

  it.each(['ride', 'carve_toe', 'carve_heel', 'tuck', 'air'])(
    'keeps actual GLB boots on the deck under pelvis motion in %s',
    (name) => {
      const root = clone(template);
      const mixer = new THREE.AnimationMixer(root);
      mixer.clipAction(clips.find((clip) => clip.name === name)!).play();
      mixer.update(0.3);
      const byName = new Map<string, THREE.Object3D>();
      root.traverse((node) => byName.set(node.name, node));
      const layer = new RiderBoneLayer();
      expect(layer.resolve(byName, root)).toBe(true);
      const feet = ['L_Foot', 'R_Foot'].map((foot) => byName.get(foot)!);
      const targets = feet.map((foot) => foot.getWorldPosition(new THREE.Vector3()));
      layer.apply(offsets, 1, 1 / 1.8);
      feet.forEach((foot, i) => {
        expect(foot.getWorldPosition(new THREE.Vector3()).distanceTo(targets[i]!)).toBeLessThan(
          1e-4,
        );
      });
    },
  );

  it('walking advances at the travel cadence while standing keeps breathing', () => {
    const avatar = new SnowboarderAvatar();
    const model = clone(template);
    model.animations = clips;
    avatar.attachSkinnedModel(model);
    avatar.setOnFoot(true);
    const input = {
      seated: false,
      onFoot: true,
      condition: 'RIDING' as const,
      conditionSec: 5,
      grounded: true,
      airtimeSec: 0,
      grabbing: false,
      speedMs: 1.2,
      edgeAngleDeg: 0,
      edgePressure: 0,
      brake: 0,
      tuck: 0,
      skatePulse: 0,
    };
    avatar.setAnimState(input);
    for (let i = 0; i < 30; i++) avatar.updateSkinned(1 / 60);
    // Animation time is observable on the loaded skeleton's mixer bindings.
    // Compare against an independently sampled walk at exactly 0.5 seconds.
    const reference = clone(template);
    const mixer = new THREE.AnimationMixer(reference);
    mixer.clipAction(clips.find((clip) => clip.name === 'walk_carry')!).play();
    mixer.update(0.5);
    const actual = avatar.object.getObjectByName('L_Calf')!;
    const expected = reference.getObjectByName('L_Calf')!;
    // The initial riding pose has faded below 8% by this point.
    expect(actual.quaternion.angleTo(expected.quaternion)).toBeLessThan(0.08);
    avatar.setAnimState({ ...input, speedMs: 0 });
    for (let i = 0; i < 120; i++) avatar.updateSkinned(1 / 60);
    const head = avatar.object.getObjectByName('Head')!;
    const before = head.quaternion.clone();
    for (let i = 0; i < 30; i++) avatar.updateSkinned(1 / 60);
    expect(head.quaternion.angleTo(before)).toBeGreaterThan(1e-3);
    avatar.dispose();
  });
});
