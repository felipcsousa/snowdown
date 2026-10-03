import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { BandMixer, ForestLodBlend, forestDissolve, type BandSlot } from './forestLodBlend';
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

describe('BandMixer screen-door packing', () => {
  // A core tile's fade order: the far impostor first, then mid, then the near
  // meshes and (once built) their decimated twins.
  const TILE_SLOTS: BandSlot[] = [{ band: 2 }, { band: 1 }, { band: 0 }, { band: 0, lite: true }];
  const FAR_ONLY: BandSlot[] = [{ band: 2 }];
  const mixer = new BandMixer();
  const pack = (slots: BandSlot[], weights: number[], liteK = 0): Array<[number, number]> =>
    mixer.intervals(slots, weights, liteK).map(({ lower, upper }) => [lower, upper]);

  // PINNED to the arithmetic setBand() replaced (fade.set(weight, lower) →
  // [lower, lower+weight)): the values below were computed from that code
  // before the extraction.
  it('splits the near weight between the full conifer and its twin', () => {
    // near fully in, twin 70 % of the way in
    expect(pack(TILE_SLOTS, [1, 0, 0], 0.7).map((v) => v.map((x) => +x.toFixed(12)))).toEqual([
      [1, 1], // far: no share
      [1, 1], // mid: no share
      [0, 0.3], // full conifer keeps (1 - liteK) of the near weight
      [0.3, 1], // the twin takes the rest
    ]);
  });

  it('hands each band its cumulative slice mid-transition', () => {
    expect(
      pack(TILE_SLOTS, [0.25, 0.35, 0.4], 0.4).map((v) => v.map((x) => +x.toFixed(12))),
    ).toEqual([
      [0.6, 1], // far: near+mid … 1
      [0.25, 0.6], // mid: near … near+mid
      [0, 0.15], // full conifer
      [0.15, 0.25], // twin
    ]);
    expect(pack(TILE_SLOTS, [0.6, 0.4, 0], 0.5).map((v) => v.map((x) => +x.toFixed(12)))).toEqual([
      [1, 1],
      [0.6, 1],
      [0, 0.3],
      [0.3, 0.6],
    ]);
  });

  it('keeps the whole near weight on the full conifer until twins exist', () => {
    // liteK is irrelevant while no lite mesh is in the tile's fades
    expect(pack([TILE_SLOTS[0]!, TILE_SLOTS[1]!, TILE_SLOTS[2]!], [0.5, 0.5, 0], 0.8)).toEqual([
      [1, 1],
      [0.5, 1],
      [0, 0.5],
    ]);
  });

  it('gives a far-only tile the whole screen door', () => {
    // the impostor's band-2 fold over the mid weight: [near+mid, near+mid+far)
    expect(pack(FAR_ONLY, [0, 0, 1], 0)).toEqual([[0, 1]]);
    expect(pack(FAR_ONLY, [0.1, 0.2, 0.7], 0).map((v) => v.map((x) => +x.toFixed(12)))).toEqual([
      [0.3, 1],
    ]);
  });

  it('folds the mid weight into the far band lower edge, as before', () => {
    // twin at liteK 1: the full conifer has nothing, the twin the whole near share
    expect(pack(TILE_SLOTS, [0.1, 0.2, 0.7], 1).map((v) => v.map((x) => +x.toFixed(12)))).toEqual([
      [0.3, 1],
      [0.1, 0.3],
      [0, 0],
      [0, 0.1],
    ]);
  });

  it('always tiles [0, 1) with complementary, non-overlapping intervals', () => {
    for (const weights of [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
      [0.42, 0.33, 0.25],
      [0.05, 0.15, 0.8],
      [0.8, 0.2, 0],
    ]) {
      for (const liteK of [0, 0.3, 0.65, 1]) {
        const intervals = mixer.intervals(TILE_SLOTS, weights, liteK);
        const covered = intervals
          .map(({ lower, upper }) => ({ lower, upper, share: upper - lower }))
          .filter(({ share }) => share > 1e-9)
          .sort((a, b) => a.lower - b.lower);
        expect(covered[0]!.lower).toBeCloseTo(0, 12);
        expect(covered[covered.length - 1]!.upper).toBeCloseTo(1, 12);
        for (let i = 1; i < covered.length; i++) {
          expect(covered[i]!.lower).toBeCloseTo(covered[i - 1]!.upper, 12);
        }
      }
    }
  });
});
