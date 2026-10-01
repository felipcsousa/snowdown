import * as THREE from 'three';

const TILE = 256;
const KINDS: Record<string, number> = {
  V_WOOD: 1,
  V_DOOR: 1,
  V_FASCIA: 1,
  V_TRIM: 1,
  V_SHUTTER: 1,
  V_STONE: 2,
  V_PLASTER: 3,
  V_SNOW: 4,
  V_AWNING: 3,
  V_AWNING2: 3,
};

/** Projection in the authored building frame, so grain follows rotated facades. */
export function surfaceCoordinates(g: THREE.BufferGeometry, material: string): void {
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const uv = new Float32Array(p.count * 2);
  const kind = new Float32Array(p.count).fill(KINDS[material] ?? 0);
  for (let i = 0; i < p.count; i++) {
    const nx = Math.abs(n?.getX(i) ?? 0),
      ny = Math.abs(n?.getY(i) ?? 1);
    const nz = Math.abs(n?.getZ(i) ?? 0);
    const horizontal = nx > nz ? p.getZ(i) : p.getX(i);
    uv[i * 2] = horizontal * 0.5;
    uv[i * 2 + 1] = (ny > Math.max(nx, nz) ? p.getZ(i) : p.getY(i)) * 0.5;
  }
  // Three's bump shader also needs a UV attribute, even with custom projection.
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('surfaceKind', new THREE.BufferAttribute(kind, 1));
}

/** Four periodic surface tiles. RGB modulates palette; alpha carries relief. */
export function createSurfaceAtlas(): THREE.DataTexture {
  const data = new Uint8Array(TILE * TILE * 4 * 4);
  const noise = (x: number, y: number): number => {
    const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  for (let kind = 0; kind < 4; kind++) {
    for (let y = 0; y < TILE; y++)
      for (let x = 0; x < TILE; x++) {
        const u = x / TILE,
          v = y / TILE;
        const fine = noise(x, y);
        let tone = 1,
          height = 0.5;
        if (kind === 0) {
          const warp = Math.sin(u * Math.PI * 2) * 0.09 + Math.sin(u * Math.PI * 6) * 0.018;
          const grain = Math.sin((v * 12 + warp * 5) * Math.PI * 2);
          const knot = Math.exp(-((u - 0.36) ** 2 * 140 + (v - 0.57) ** 2 * 230));
          const rings = Math.sin(Math.hypot((u - 0.36) * 3, (v - 0.57) * 7) * 35);
          const joint = (v * 6) % 1 < 0.022;
          const weather = Math.sin(u * Math.PI * 4) * Math.sin(v * Math.PI * 2);
          tone = joint
            ? 0.68
            : 0.86 + grain * 0.085 + fine * 0.045 - knot * (0.13 + rings * 0.07) + weather * 0.035;
          height = joint ? 0.24 : 0.5 + grain * 0.1 - knot * 0.08;
        } else if (kind === 1) {
          const row = Math.floor(v * 4),
            offset = (row % 2) * 0.5;
          const bx = (u * 3 + offset) % 1,
            by = (v * 4) % 1;
          const mortar = bx < 0.025 || by < 0.04;
          const block = noise(Math.floor(u * 3 + offset), row);
          tone = mortar ? 0.65 : 0.83 + block * 0.14 + fine * 0.055;
          height = mortar ? 0.18 : 0.58 + fine * 0.09;
        } else if (kind === 2) {
          tone = 0.94 + fine * 0.055;
          height = 0.5 + fine * 0.13;
        } else {
          tone = 0.97 + fine * 0.03;
          height = 0.5 + fine * 0.045;
        }
        const index = (y * TILE * 4 + kind * TILE + x) * 4;
        data[index] = data[index + 1] = data[index + 2] = Math.round(tone * 255);
        data[index + 3] = Math.round(height * 255);
      }
  }
  const texture = new THREE.DataTexture(data, TILE * 4, TILE, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** Single atlas and material preserve village batching. No per-building textures. */
export function applyVillageSurfaces(material: THREE.MeshStandardMaterial): THREE.DataTexture {
  const atlas = createSurfaceAtlas();
  material.bumpMap = atlas;
  material.bumpScale = 0.035;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float surfaceKind;\nvarying float vSurfaceKind;\nvarying vec2 vSurfaceUv;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvSurfaceKind = surfaceKind;\nvSurfaceUv = uv;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <bumpmap_pars_fragment>',
        `#include <bumpmap_pars_fragment>
        varying float vSurfaceKind;
        varying vec2 vSurfaceUv;
        vec4 villageSample(vec2 p) {
          vec2 tile = fract(p);
          // Half texel inset avoids leaking into the adjacent material tile.
          vec2 at = vec2((max(0.0, vSurfaceKind - 1.0) + mix(0.004, 0.996, tile.x)) / 4.0,
                         mix(0.004, 0.996, tile.y));
          return texture2D(bumpMap, at);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (vSurfaceKind > 0.5) diffuseColor.rgb *= villageSample(vSurfaceUv).rgb;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        if (vSurfaceKind > 0.5) roughnessFactor = clamp(roughnessFactor + (villageSample(vSurfaceUv).a - 0.5) * 0.22, 0.2, 1.0);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `
        if (vSurfaceKind > 0.5) {
          float relief = villageSample(vSurfaceUv).a;
          float dx = villageSample(vSurfaceUv + dFdx(vSurfaceUv)).a - relief;
          float dy = villageSample(vSurfaceUv + dFdy(vSurfaceUv)).a - relief;
          normal = perturbNormalArb(-vViewPosition, normal, vec2(dx, dy) * bumpScale, faceDirection);
        }`,
      );
  };
  material.customProgramCacheKey = () => 'village-surfaces-v2';
  return atlas;
}
