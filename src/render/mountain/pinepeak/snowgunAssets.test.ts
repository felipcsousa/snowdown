import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { SnowgunAssets } from './snowgunAssets';
import type { MeshTemplate } from './pinepeakLibrary';

function template(): MeshTemplate {
  return { geometry: new THREE.BoxGeometry(), materials: [new THREE.MeshStandardMaterial()] };
}

it('deduplicates concurrent requests and owns cached templates until library disposal', async () => {
  const asset = template();
  const geometryDispose = vi.spyOn(asset.geometry, 'dispose');
  const materialDispose = vi.spyOn(asset.materials[0]!, 'dispose');
  const loader = vi.fn(async () => asset);
  const assets = new SnowgunAssets(loader);
  const first = assets.load('tower');
  expect(assets.load('tower')).toBe(first);
  expect(await first).toBe(asset);
  expect(assets.templates.tower).toBe(asset);
  assets.dispose();
  assets.dispose();
  expect(geometryDispose).toHaveBeenCalledTimes(1);
  expect(materialDispose).toHaveBeenCalledTimes(1);
  expect(await assets.load('mobile')).toBeNull();
  expect(loader).toHaveBeenCalledTimes(1);
});

it('releases a late download without publishing it into a retired library', async () => {
  const asset = template();
  const geometryDispose = vi.spyOn(asset.geometry, 'dispose');
  let finish!: (value: MeshTemplate) => void;
  const assets = new SnowgunAssets(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const request = assets.load('tripod');
  assets.dispose();
  finish(asset);
  expect(await request).toBeNull();
  expect(assets.templates.tripod).toBeUndefined();
  expect(geometryDispose).toHaveBeenCalledTimes(1);
});

it('keeps unavailable detail from retrying every render frame', async () => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const loader = vi.fn(async () => {
    throw new Error('network failure');
  });
  const assets = new SnowgunAssets(loader);
  try {
    expect(await assets.load('mobile')).toBeNull();
    expect(await assets.load('mobile')).toBeNull();
    expect(loader).toHaveBeenCalledTimes(1);
  } finally {
    assets.dispose();
    warning.mockRestore();
  }
});
