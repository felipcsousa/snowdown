import * as THREE from 'three';

export type AssetSurface =
  'wood' | 'stone' | 'metal' | 'rubber' | 'fabric' | 'fur' | 'pine' | 'bark';
const KINDS: AssetSurface[] = ['wood', 'stone', 'metal', 'rubber', 'fabric', 'fur', 'pine', 'bark'];
const SIZE = 256;
let shared: THREE.DataTexture | null = null;
let references = 0;
const applied = new WeakSet<THREE.Material>();

/** Repeating grayscale colour/relief atlas; preserves each asset's palette. */
export function createAssetSurfaceAtlas(): THREE.DataTexture {
  const data = new Uint8Array(SIZE * SIZE * KINDS.length * 4);
  for (let kind = 0; kind < KINDS.length; kind++) {
    for (let y = 0; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++) {
        const u = x / SIZE,
          v = y / SIZE;
        const hash = Math.sin(x * 127.1 + y * 311.7 + kind * 73) * 43758.5453;
        const noise = hash - Math.floor(hash);

        const tau = Math.PI * 2;
        const broad =
          Math.sin((u + Math.sin(v * tau) * 0.14) * tau * 3) *
          Math.cos((v + Math.sin(u * tau) * 0.09) * tau * 2);
        let pattern = 0;
        let wear = 0;
        switch (KINDS[kind]) {
          case 'wood': {
            const du = Math.min(Math.abs(u - 0.34), 1 - Math.abs(u - 0.34));
            const dv = Math.min(Math.abs(v - 0.61), 1 - Math.abs(v - 0.61));
            const knot = Math.exp(-(du * du * 75 + dv * dv * 240));
            const knotRings = Math.sin(Math.hypot(du * 2.8, dv * 7) * 54);
            const grain =
              v * 16 + Math.sin(u * tau) * 0.25 + Math.sin(u * tau * 3) * 0.045 + knot * 0.8;
            pattern =
              Math.sin(grain * tau) * 0.28 + Math.sin(grain * tau * 2.9) * 0.11 + broad * 0.18;
            wear = knot * (0.11 + knotRings * 0.045);
            break;
          }
          case 'stone': {
            const strata = Math.sin((v * 5 + Math.sin(u * tau * 2) * 0.26) * tau);
            const fracture = Math.abs(Math.sin((u * 3 + v * 2 + Math.sin(v * tau) * 0.25) * tau));
            const crack = 1 - THREE.MathUtils.smoothstep(fracture, 0.025, 0.12);
            pattern = broad * 0.7 + strata * 0.16 - crack * 0.45;
            wear = crack * 0.11;
            break;
          }
          case 'metal':
            pattern = Math.sin(v * 64 * tau) * 0.07 + broad * 0.12;
            wear = noise > 0.997 ? 0.09 : 0;
            break;
          case 'rubber':
            pattern = Math.cos(u * 16 * Math.PI * 2) * Math.cos(v * 16 * Math.PI * 2) * 0.4;
            break;
          case 'fabric':
            pattern = (Math.sin(u * 32 * Math.PI * 2) + Math.sin(v * 32 * Math.PI * 2)) * 0.25;
            break;
          case 'fur':
            pattern = Math.sin((u * 37 + Math.sin(v * 12.57) * 0.4) * Math.PI * 2) * 0.55;
            break;
          case 'pine':
            // Quiet irregular foliage grain instead of conspicuous diagonal stripes.
            pattern = broad * 0.16 + Math.sin((u * 19 + Math.sin(v * tau * 3) * 0.3) * tau) * 0.055;
            break;
          case 'bark': {
            const groove = Math.abs(Math.sin((u * 13 + Math.sin(v * tau * 2) * 0.12) * tau));
            const fissure = 1 - THREE.MathUtils.smoothstep(groove, 0.04, 0.19);
            pattern = broad * 0.35 - fissure * 0.65 + Math.sin(v * tau * 17) * 0.08;
            wear = fissure * 0.1;
            break;
          }
        }
        const tone = 0.96 + pattern * 0.13 + (noise - 0.5) * 0.035 - wear;
        const i = (y * SIZE * KINDS.length + kind * SIZE + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = Math.round(THREE.MathUtils.clamp(tone, 0, 1) * 255);
        data[i + 3] = Math.round((0.5 + pattern * 0.27 + (noise - 0.5) * 0.07 - wear * 0.3) * 255);
      }
  }
  const texture = new THREE.DataTexture(data, SIZE * KINDS.length, SIZE, THREE.RGBAFormat);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/** Composes with foliage animation and shares one atlas across all props. */
export function applyAssetSurface(
  material: THREE.MeshStandardMaterial,
  kind: AssetSurface,
  scale = 1,
): void {
  if (applied.has(material)) return;
  applied.add(material);
  const atlas = shared ?? (shared = createAssetSurfaceAtlas());
  references++;
  let released = false;
  material.addEventListener('dispose', () => {
    if (released) return;
    released = true;
    references--;
    if (references === 0) {
      atlas.dispose();
      shared = null;
    }
  });
  const previous = material.onBeforeCompile;
  const cacheKey = material.customProgramCacheKey();
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer);
    shader.uniforms.uAssetAtlas = { value: atlas };
    shader.uniforms.uAssetKind = { value: KINDS.indexOf(kind) };
    shader.uniforms.uAssetScale = { value: scale };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vAssetPosition;\nvarying vec3 vAssetNormal;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvAssetPosition = position;\nvAssetNormal = normal;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uAssetAtlas;
        uniform float uAssetKind;
        uniform float uAssetScale;
        varying vec3 vAssetPosition;
        varying vec3 vAssetNormal;
        vec4 assetSample(vec2 p, float kind) {
          vec2 tile = mix(vec2(0.004), vec2(0.996), fract(p));
          return texture2D(uAssetAtlas, vec2((kind + tile.x) / 8.0, tile.y));
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 axis = abs(normalize(vAssetNormal));
        vec2 assetUv = axis.y > max(axis.x, axis.z) ? vAssetPosition.xz : axis.x > axis.z ? vAssetPosition.zy : vAssetPosition.xy;
        assetUv *= uAssetScale;
        float activeAssetKind = uAssetKind;
        if (uAssetKind > 5.5 && uAssetKind < 6.5 && diffuseColor.r > diffuseColor.g * 1.12) { activeAssetKind = 7.0; }
        float assetDistanceFade = 1.0 - smoothstep(100.0, 220.0, length(vViewPosition));
        vec4 surfaceDetail = vec4(1.0, 1.0, 1.0, 0.5);
        if (assetDistanceFade > 0.0) surfaceDetail = assetSample(assetUv, activeAssetKind);
        float snowMask = smoothstep(0.65, 0.9, min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b)));
        float detailAmount = (1.0 - snowMask * 0.92) * assetDistanceFade;
        diffuseColor.rgb *= mix(vec3(1.0), surfaceDetail.rgb, detailAmount);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + (surfaceDetail.a - 0.5) * 0.16 * detailAmount, 0.08, 1.0);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
        vec3 rx = cross(sy, normal), ry = cross(normal, sx);
        float determinant = dot(sx, rx);
        vec2 reliefGradient = vec2(dFdx(surfaceDetail.a), dFdy(surfaceDetail.a));
        vec3 gradient = sign(determinant) * (reliefGradient.x * rx + reliefGradient.y * ry);
        if (abs(determinant) > 0.00000001) normal = normalize(abs(determinant) * normal - gradient * mix(0.035, 0.008, step(5.5, activeAssetKind) * (1.0 - step(6.5, activeAssetKind))) * detailAmount);`,
      );
  };
  material.customProgramCacheKey = () => `${cacheKey}:asset-surface-v2-${kind}-${scale}`;
  material.needsUpdate = true;
}

export function surfaceForMaterial(name: string): AssetSurface | null {
  if (/glass|window|snow|face|lamp|light/i.test(name)) return null;
  if (/bark/i.test(name)) return 'bark';
  if (/wood|timber|seat.*wood/i.test(name)) return 'wood';
  if (/rubber|track|tire|belt/i.test(name)) return 'rubber';
  if (/fabric|seat|cushion|cloth/i.test(name)) return 'fabric';
  if (/stone|rock/i.test(name)) return 'stone';
  return 'metal';
}
