import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { SceneryResidency, type SceneryChunk } from './sceneryResidency';

function camera() {
  return new THREE.PerspectiveCamera(70, 1, 0.1, 2000);
}
function chunk(z: number) {
  const dispose = vi.fn();
  const create = vi.fn(() => ({ root: new THREE.Group(), dispose }));
  return { bounds: new THREE.Sphere(new THREE.Vector3(0, 0, z), 5), create, dispose };
}
describe('scenery residency', () => {
  it('prioritizes nearby visible chunks and caps construction per frame', () => {
    const root = new THREE.Group();
    const chunks = [-250, -180, -100, 200].map(chunk);
    const cache = new SceneryResidency(root, chunks, {
      rangeM: 350,
      graceSec: 5,
      buildsPerUpdate: 2,
    });
    cache.update(camera(), 0);
    expect(chunks.map((c) => c.create.mock.calls.length)).toEqual([0, 1, 1, 0]);
    expect(cache.stats()).toMatchObject({ resident: 2, queued: 1 });
    cache.update(camera(), 0.1);
    expect(cache.stats()).toMatchObject({ resident: 3, queued: 0 });
    cache.dispose();
    expect(root.children).toHaveLength(0);
  });
  it('prewarms frustum edges without changing the construction budget', () => {
    const c = camera();
    const edge = chunk(-150);
    edge.bounds.center.x = 150;
    const strict = new SceneryResidency(new THREE.Group(), [edge]);
    strict.update(c, 0);
    expect(edge.create).not.toHaveBeenCalled();
    const warm = new SceneryResidency(new THREE.Group(), [edge], {
      rangeM: 350,
      graceSec: 5,
      buildsPerUpdate: 1,
      frustumMarginM: 100,
    });
    warm.update(c, 0);
    expect(edge.create).toHaveBeenCalledTimes(1);
    expect(warm.stats().resident).toBe(1);
    warm.dispose();
    strict.dispose();
  });
  it('reacts to a stationary camera rotation, caches briefly, then evicts and rebuilds', () => {
    const c = camera();
    const front = chunk(-150);
    const root = new THREE.Group();
    const cache = new SceneryResidency(root, [front]);
    cache.update(c, 0);
    c.rotation.y = Math.PI;
    cache.update(c, 1);
    expect(root.children[0]!.visible).toBe(false);
    expect(front.dispose).not.toHaveBeenCalled();
    c.rotation.y = 0;
    cache.update(c, 2);
    expect(front.create).toHaveBeenCalledTimes(1);
    expect(root.children[0]!.visible).toBe(true);
    c.rotation.y = Math.PI;
    cache.update(c, 8);
    expect(front.dispose).toHaveBeenCalledTimes(1);
    expect(root.children).toHaveLength(0);
    c.rotation.y = 0;
    cache.update(c, 9);
    expect(front.create).toHaveBeenCalledTimes(2);
    cache.dispose();
    cache.dispose();
    expect(front.dispose).toHaveBeenCalledTimes(2);
  });
  it('keeps nearby shadow casters and a fallback while asynchronous detail is unavailable', () => {
    const root = new THREE.Group();
    const closeBehind = chunk(30);
    let ready = false;
    const delayed: SceneryChunk = {
      bounds: new THREE.Sphere(new THREE.Vector3(0, 0, -100), 5),
      create: () => (ready ? { root: new THREE.Group(), dispose: vi.fn() } : null),
    };
    const cache = new SceneryResidency(root, [delayed, closeBehind]);
    cache.update(camera(), 0);
    expect(cache.stats()).toMatchObject({ resident: 1, queued: 1 });
    ready = true;
    cache.update(camera(), 1);
    expect(cache.stats()).toMatchObject({ resident: 2, queued: 0 });
    cache.dispose();
  });
});
