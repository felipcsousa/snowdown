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
