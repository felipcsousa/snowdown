import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { Passengers, type ChairLine, type ChairFeed } from './crowdChairs';
import type { CrowdRig, Sight } from './crowdFigure';
import type { BoardSet } from './crowdBoards';

it('keeps passenger morph capacity when visibility grows from zero to a full chair line', () => {
  const material = new THREE.MeshBasicMaterial();
  const group = new THREE.Group();
  const rig = {
    materials: [material],
    bodyLocal: new THREE.Matrix4(),
    bake: (_clip: string, phase = 0) => {
      const geometry = new THREE.BoxGeometry(1, 1, 1);
      geometry.translate(0, phase * 0.02, 0);
      return { geometry, frontFoot: new THREE.Vector3(0, phase * 0.02, 0) };
    },
  } as unknown as CrowdRig;
  const boards = { place: vi.fn(), colour: vi.fn(), hide: vi.fn() } as unknown as BoardSet;
  const passengers = new Passengers(rig, boards, 0, group);
  const feed = { chairMatrix: (_index: number, out: THREE.Matrix4) => out.identity() } as ChairFeed;
  const line = {
    *occupied() {
      for (let chair = 0; chair < 20; chair++)
        yield [chair, [{ side: 1, jacket: 0, board: 0 }], feed];
    },
  } as unknown as ChairLine;
  const sight = {} as Sight;
  passengers.draw([], sight, 1 / 60);
  expect(() => passengers.draw([line], sight, 1 / 60)).not.toThrow();
  const mesh = group.children[0] as THREE.InstancedMesh;
  expect(mesh.count).toBe(14);
  expect(mesh.morphTexture!.image.height).toBe(14);
  const first = mesh.morphTexture!.image.data!.slice(0, 4);
  passengers.draw([line], sight, 0.5);
  expect(mesh.morphTexture!.image.data!.slice(0, 4)).not.toEqual(first);
  expect(boards.place).toHaveBeenCalledTimes(28);
  passengers.dispose();
  material.dispose();
});
