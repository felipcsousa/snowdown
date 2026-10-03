import * as THREE from 'three';

/** Retarget from the current mix, including when the rider reverses at a boundary. */
export class ForestLodBlend {
  readonly weights = [0, 0, 1];
  private start = [...this.weights];
  private target = 2;
  private started = 0;
  constructor(private readonly duration = 0.3) {}
  set(band: number, now: number): void {
    this.update(now);
    if (band === this.target) return;
    this.start = [...this.weights];
    this.target = band;
    this.started = now;
  }
  update(now: number): void {
    const t = THREE.MathUtils.clamp((now - this.started) / this.duration, 0, 1);
    const eased = t * t * (3 - 2 * t);
    for (let i = 0; i < 3; i++)
      this.weights[i] = this.start[i]! * (1 - eased) + (i === this.target ? eased : 0);
  }
  reset(): void {
    this.weights[0] = this.weights[1] = this.start[0] = this.start[1] = 0;
    this.weights[2] = this.start[2] = 1;
    this.target = 2;
  }
}

/** Opaque screen-door fade: no alpha sorting or transparent foliage overdraw. */
export function forestDissolve(mesh: THREE.InstancedMesh) {
  if (Array.isArray(mesh.material)) throw new Error('Forest dissolve requires a single material');
  const source = mesh.material;
  const material = source.clone();
  material.onBeforeCompile = source.onBeforeCompile;
  material.customProgramCacheKey = source.customProgramCacheKey.bind(source);
  const coverage = { value: 1 };
  const interval = { value: new THREE.Vector2(0, 1) };
  const patch = (m: THREE.Material) => {
    const previous = m.onBeforeCompile;
    const key = m.customProgramCacheKey();
    m.onBeforeCompile = function (shader, renderer) {
      previous.call(this, shader, renderer);
      shader.uniforms.uForestCoverage = coverage;
      shader.uniforms.uForestInterval = interval;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vForestSeed;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vForestSeed = 0.0;
          #ifdef USE_INSTANCING
          vForestSeed = dot(instanceMatrix[3].xz, vec2(0.173,0.317));
          #endif`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform float uForestCoverage;\nuniform vec2 uForestInterval;\nvarying float vForestSeed;',
        )
        .replace(
          '#include <clipping_planes_fragment>',
          `#include <clipping_planes_fragment>
          if (uForestCoverage < 0.9999) {
            float threshold = fract(52.9829189 * fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715)) + vForestSeed));
            if (threshold < uForestInterval.x || threshold >= uForestInterval.y) discard;
          }`,
        );
    };
    m.customProgramCacheKey = () => `${key}:forest-dissolve-v1`;
  };
  patch(material);
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  patch(depth);
  mesh.material = material;
  mesh.customDepthMaterial = depth;
  return {
    set(weight: number, lower = 0) {
      interval.value.set(lower, lower + weight);
      coverage.value = weight;
      mesh.visible = weight > 0.001;
    },
    dispose() {
      material.dispose();
      depth.dispose();
    },
  };
}

/** One mesh's place in a tile's dissolve: which LOD band draws it, and whether
 *  it is the near band's decimated twin. */
export interface BandSlot {
  band: number;
  lite?: boolean;
}

/** Complementary screen-door interval [lower, upper) — forestDissolve.set()'s
 *  weight and lower, derived. */
export interface BandInterval {
  lower: number;
  upper: number;
}

/**
 * Packs a tile's three band weights into one screen-door interval per mesh,
 * cumulative in band order: the full conifer and (once built) its decimated
 * twin split the near band's share between them, then the mid and far weights
 * follow on — so the intervals tile [0, 1) with no hole and no overlap, and a
 * mesh dissolving out hands its exact slice to the next one dissolving in.
 * (This used to be hand-rolled arithmetic at every fade in pinepeakForest.)
 */
export class BandMixer {
  intervals(slots: readonly BandSlot[], weights: readonly number[], liteK = 0): BandInterval[] {
    const near = weights[0]!;
    const mid = weights[1]!;
    const far = weights[2]!;
    const hasLite = slots.some((slot) => slot.lite);
    // The near weight splits between the twin — its `liteK` share, taken off
    // the END of the near band's interval — and the full conifer.
    const full = hasLite ? near * (1 - liteK) : near;
    return slots.map((slot) => {
      if (slot.band === 0) {
        return slot.lite ? { lower: full, upper: near } : { lower: 0, upper: full };
      }
      const lower = slot.band === 1 ? near : near + mid;
      return { lower, upper: lower + (slot.band === 1 ? mid : far) };
    });
  }
}
