import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { RiderBoneLayer } from './riderBoneLayer';
import { RiderBodyDynamics } from './riderBodyDynamics';

function rig() {
  const root = new THREE.Group();
  const nodes = new Map<string, THREE.Object3D>();
  const joint = (name: string, parent: THREE.Object3D, x: number, y: number, z: number) => {
    const node = new THREE.Bone();
    node.name = name;
    node.position.set(x, y, z);
    parent.add(node);
    nodes.set(name, node);
    return node;
  };
  const hip = joint('Hip', root, 0, 1, 0);
  const waist = joint('Waist', hip, 0, 0.1, 0);
  const spine1 = joint('Spine01', waist, 0, 0.1, 0);
  const spine2 = joint('Spine02', spine1, 0, 0.1, 0);
  const neck = joint('NeckTwist01', spine2, 0, 0.1, 0);
  joint('Head', neck, 0, 0.1, 0);
  joint('L_Upperarm', spine2, 0.2, 0, 0);
  joint('R_Upperarm', spine2, -0.2, 0, 0);
  for (const [side, x] of [
    ['L', 0.2],
    ['R', -0.2],
  ] as const) {
    const thigh = joint(`${side}_Thigh`, hip, x, 0, 0);
    const calf = joint(`${side}_Calf`, thigh, 0, -0.45, 0.18);
    joint(`${side}_Foot`, calf, 0, -0.45, -0.18);
  }
  const layer = new RiderBoneLayer();
  expect(layer.resolve(nodes, root)).toBe(true);
  return { root, nodes, layer };
}

describe('RiderBoneLayer contacts', () => {
  it.each([0, 0.7])('keeps boots planted when hips compress and shift under root yaw %s', (yaw) => {
    const { root, nodes, layer } = rig();
    root.rotation.y = yaw;
    const feet = ['L_Foot', 'R_Foot'].map((name) => nodes.get(name)!);
    const positions = feet.map((foot) => foot.getWorldPosition(new THREE.Vector3()));
    const rotations = feet.map((foot) => foot.getWorldQuaternion(new THREE.Quaternion()));
    const pose = new RiderBodyDynamics().update(
      {
        active: false,
        grounded: true,
        grabbing: false,
        speedMs: 0,
        edgeDeg: 0,
        edgePressure: 0,
        skid: 0,
        roughness: 0,
        vy: 0,
        heightAboveGround: 0,
        airtimeSec: 0,
        spinRad: 0,
        steer: 0,
        weightFore: 0,
        brake: 0,
        tuck: 0,
        bankRad: 0,
        switchBlend: 0,
      },
      1 / 60,
    );
    layer.apply({ ...pose, compressM: 0.15, hipNoseM: 0.05, hipToeM: 0.07 }, 1, 1);
    feet.forEach((foot, i) => {
      expect(foot.getWorldPosition(new THREE.Vector3()).distanceTo(positions[i]!)).toBeLessThan(
        1e-5,
      );
      expect(foot.getWorldQuaternion(new THREE.Quaternion()).angleTo(rotations[i]!)).toBeLessThan(
        1e-5,
      );
    });
  });
});

it('does not accumulate procedural rotations over constant cached clip tracks', () => {
  const { root, nodes, layer } = rig();
  const mixer = new THREE.AnimationMixer(root);
  const tracks = Array.from(nodes.values()).flatMap((bone) => [
    new THREE.QuaternionKeyframeTrack(`${bone.name}.quaternion`, [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
    new THREE.VectorKeyframeTrack(
      `${bone.name}.position`,
      [0, 1],
      [...bone.position.toArray(), ...bone.position.toArray()],
    ),
  ]);
  mixer.clipAction(new THREE.AnimationClip('constant-tuck', 1, tracks)).play();
  const pose = {
    weight: 1,
    compressM: 0.15,
    hipNoseM: 0.03,
    hipToeM: 0.04,
    fold: 0.45,
    twist: 0.12,
    bend: 0.05,
    headRoll: 0.03,
    headYaw: 0.2,
    headNod: 0.05,
    armFront: 0.1,
    armRear: 0.1,
    armSwing: 0.1,
    boardFlexM: 0,
    boardFlexBias: 0,
    boardTwist: 0,
  };
  mixer.update(1 / 60);
  layer.apply(pose, 1, 1);
  const expected = Array.from(nodes.values()).map((bone) => ({
    position: bone.position.clone(),
    quaternion: bone.quaternion.clone(),
  }));
  for (let frame = 0; frame < 600; frame++) {
    layer.restore();
    mixer.update(1 / 60);
    layer.apply(pose, 1, 1);
  }
  Array.from(nodes.values()).forEach((bone, i) => {
    expect(bone.position.distanceTo(expected[i]!.position)).toBeLessThan(1e-6);
    expect(bone.quaternion.angleTo(expected[i]!.quaternion)).toBeLessThan(1e-6);
  });
  layer.restore();
  mixer.update(1 / 60);
  expect(nodes.get('Spine01')!.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-6);
});
