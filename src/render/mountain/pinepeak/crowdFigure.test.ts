import * as THREE from 'three';
import { expect, it } from 'vitest';
import { Figure } from './crowdFigure';

function figure() {
  const root = new THREE.Group();
  const hip = new THREE.Bone();
  hip.name = 'Hip';
  root.add(hip);
  const neck = new THREE.Bone();
  neck.name = 'NeckTwist01';
  hip.add(neck);
  const head = new THREE.Bone();
  head.name = 'Head';
  neck.add(head);
  const clip = (name: string, hipY: number) =>
    new THREE.AnimationClip(name, 2, [
      new THREE.VectorKeyframeTrack('Hip.position', [0, 2], [0, hipY, 0, 0, hipY, 0]),
      ...['Head', 'NeckTwist01'].map(
        (name) =>
          new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, [0, 2], [0, 0, 0, 1, 0, 0, 0, 1]),
      ),
    ]);
  const material = new THREE.MeshBasicMaterial();
  const figure = new Figure(
    root,
    () => {},
    material,
    [],
    [clip('stand', 1), clip('chat', 1)],
    [],
    0,
    false,
  );
  figure.see(10);
  figure.snapTo('stand');
  return { figure, material };
}

it('NPC gaze stays bounded and returns to the clip after sustained attention', () => {
  const { figure: f, material } = figure();
  for (let i = 0; i < 600; i++) f.animate(1 / 60, i, 4, 0.8);
  const head = f.body.getObjectByName('Head')!;
  expect(
    head.getWorldQuaternion(new THREE.Quaternion()).angleTo(new THREE.Quaternion()),
  ).toBeCloseTo(0.8, 4);
  for (let i = 0; i < 180; i++) f.animate(1 / 60, i, 4, 0);
  expect(
    head.getWorldQuaternion(new THREE.Quaternion()).angleTo(new THREE.Quaternion()),
  ).toBeLessThan(0.01);
  f.dispose();
  material.dispose();
});

it('NPC crossfades retain the pelvis height rather than blending through the bind pose', () => {
  const { figure: f, material } = figure();
  f.animate(1 / 60, 0, 4, 0);
  f.rest();
  f.aim('chat', 1);
  for (let i = 0; i < 90; i++) {
    f.animate(1 / 60, i, 4, 0);
    expect(f.body.getObjectByName('Hip')!.position.y).toBeCloseTo(1, 6);
  }
  f.dispose();
  material.dispose();
});
