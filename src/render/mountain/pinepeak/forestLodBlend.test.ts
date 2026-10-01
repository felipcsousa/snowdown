import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ForestLodBlend, forestDissolve } from './forestLodBlend';
import { applyAssetSurface } from './assetSurfaces';
import { foliageMaterialContact } from './pinepeakFoliageMaterial';

describe('opaque forest LOD transitions', () => {
  it('retains the old silhouette at entry and preserves total coverage through reversal', () => {
    const blend = new ForestLodBlend();
    blend.set(0, 10);
    expect(blend.weights).toEqual([0, 0, 1]);
    blend.update(10.15);
    expect(blend.weights[0]).toBeCloseTo(0.5);
    expect(blend.weights[2]).toBeCloseTo(0.5);
    const before = [...blend.weights];
    blend.set(1, 10.15);
    expect(blend.weights).toEqual(before);
    for (const now of [10.2, 10.3, 10.4, 10.5]) {
      blend.update(now);
      expect(blend.weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
      expect(blend.weights.every((weight) => weight >= 0 && weight <= 1)).toBe(true);
    }
    expect(blend.weights).toEqual([0, 1, 0]);
    blend.reset();
    expect(blend.weights).toEqual([0, 0, 1]);
  });
  it('composes foliage, surface and complementary dissolve intervals in main and shadow passes', () => {
    const source = new THREE.MeshStandardMaterial();
    foliageMaterialContact(source);
    applyAssetSurface(source, 'pine');
    const sourceDisposal = vi.spyOn(source, 'dispose');
    const geometry = new THREE.ConeGeometry();
    const mesh = new THREE.InstancedMesh(geometry, source, 1);
    const fade = forestDissolve(mesh);
    const compile = (material: THREE.Material) => {
      const shader = {
        uniforms: {},
        vertexShader: '#include <common>\n#include <begin_vertex>',
        fragmentShader:
          '#include <common>\n#include <clipping_planes_fragment>\n#include <color_fragment>\n#include <normal_fragment_maps>',
      } as Parameters<typeof material.onBeforeCompile>[0];
      material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
      return shader;
    };
    const main = compile(mesh.material as THREE.Material);
    const depth = compile(mesh.customDepthMaterial!);
    expect(main.vertexShader).toContain('uFoliageContact');
    expect(main.fragmentShader).toContain('uAssetAtlas');
    expect(main.fragmentShader).toContain('threshold < uForestInterval.x');
    expect(depth.uniforms.uForestInterval).toBe(main.uniforms.uForestInterval);
    fade.set(0.3, 0.2);
    expect(main.uniforms.uForestInterval!.value.toArray()).toEqual([0.2, 0.5]);
    expect((mesh.material as THREE.Material).transparent).toBe(false);
    const cloneDisposal = vi.spyOn(mesh.material as THREE.Material, 'dispose');
    const shadowDisposal = vi.spyOn(mesh.customDepthMaterial!, 'dispose');
    fade.dispose();
    expect(cloneDisposal).toHaveBeenCalledTimes(1);
    expect(shadowDisposal).toHaveBeenCalledTimes(1);
    expect(sourceDisposal).not.toHaveBeenCalled();
    source.dispose();
    geometry.dispose();
    mesh.dispose();
  });
});
