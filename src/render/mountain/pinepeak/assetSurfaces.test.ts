import * as THREE from 'three';
import { expect, it } from 'vitest';
import { applyAssetSurface, createAssetSurfaceAtlas } from './assetSurfaces';

it('shares surface textures and releases them once when the last material is disposed', () => {
  const a = new THREE.MeshStandardMaterial(),
    b = new THREE.MeshStandardMaterial();
  applyAssetSurface(a, 'wood');
  applyAssetSurface(b, 'metal');
  const compile = (m: THREE.MeshStandardMaterial) => {
    const shader = {
      uniforms: {},
      vertexShader: '#include <common>\n#include <begin_vertex>',
      fragmentShader:
        '#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>',
    } as Parameters<typeof m.onBeforeCompile>[0];
    m.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    return shader.uniforms.uAssetAtlas!.value as THREE.Texture;
  };
  const texture = compile(a);
  expect(compile(b)).toBe(texture);
  let disposals = 0;
  texture.addEventListener('dispose', () => disposals++);
  a.dispose();
  a.dispose();
  expect(disposals).toBe(0);
  b.dispose();
  expect(disposals).toBe(1);
  const c = new THREE.MeshStandardMaterial();
  applyAssetSurface(c, 'wood');
  expect(compile(c)).not.toBe(texture);
  c.dispose();
});
it('uses one bounded atlas with distinct stone relief and fine fabric weave', () => {
  const atlas = createAssetSurfaceAtlas();
  expect(atlas.image.data!.byteLength).toBeLessThanOrEqual(2 * 1024 * 1024);
  const { width, height, data } = atlas.image;
  const tileWidth = width / 8;
  const range = (kind: number) => {
    const values = new Set<number>();
    for (let y = 0; y < height; y++)
      for (let x = 0; x < tileWidth; x++)
        values.add(data![(y * width + kind * tileWidth + x) * 4 + 3]!);
    return values.size;
  };
  expect(range(1)).toBeGreaterThan(range(4));
  atlas.dispose();
});
