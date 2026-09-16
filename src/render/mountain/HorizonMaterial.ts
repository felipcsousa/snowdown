import * as THREE from 'three';
import { HORIZON_COLOR, SUN_DIR, ZENITH_COLOR } from '../SkyDome';

/**
 * Horizon material (P10 fidelity pass 2): non-collidable horizon geometry
 * (skirt, distant Andes rings). The authored rings are extremely coarse
 * (~200 verts), so this shader does the heavy lifting:
 *  - VERTEX: displaces the rings upward along a ridged-fbm heightfield over
 *    world XZ — flat silhouette cards become massifs with real peaks;
 *  - FRAGMENT: rebuilds the same heightfield analytically to derive a
 *    procedural normal (independent of tessellation), lambert-shades sunlit
 *    snow vs blue shadow, exposes dark rock on steep couloirs, then applies
 *    aerial perspective capped per layer (hazeMax).
 * No lighting/fog dependency — the haze mix IS the atmospheric perspective.
 */

const NOISE_GLSL = /* glsl */ `
  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm4(vec2 p) {
    float v = 0.0;
    float amp = 0.55;
    for (int k = 0; k < 4; k++) {
      v += amp * vnoise(p);
      p = p * 2.23 + vec2(13.1, 7.7);
      amp *= 0.5;
    }
    return v;
  }

  // Ridged heightfield in world units (the massif profile, shared by the
  // vertex displacement and the fragment normal so they agree).
  float ridgeHeight(vec2 wp, float freq, vec2 seed, float amp) {
    vec2 p = wp * freq + seed;
    float r = 1.0 - abs(2.0 * fbm4(p) - 1.0);
    r = pow(max(r, 0.0), 1.7);
    float r2 = 1.0 - abs(2.0 * fbm4(p * 3.1 + 7.7) - 1.0);
    r += 0.24 * pow(max(r2, 0.0), 2.2) - 0.1;
    return max(r, 0.0) * amp;
  }
`;

const VERTEX = /* glsl */ `
  varying vec3 vWorldPos;
  uniform float uAmp;
  uniform float uFreq;
  uniform vec2 uSeed;
  ${NOISE_GLSL}
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    wp.y += ridgeHeight(wp.xz, uFreq, uSeed, uAmp);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FRAGMENT = /* glsl */ `
  varying vec3 vWorldPos;
  uniform vec3 hazeColor;
  uniform vec3 zenithColor;
  uniform vec3 sunDir;
  uniform vec3 cameraPos;
  uniform float hazeMax;
  uniform float uAmp;
  uniform float uFreq;
  uniform vec2 uSeed;
  uniform float uHazeDist;
  ${NOISE_GLSL}

  void main() {
    // --- procedural normal from the same heightfield as the displacement ---
    vec3 n = vec3(0.0, 1.0, 0.0);
    float rockNoise = 0.5;
    if (uAmp > 0.5) {
      float e = 14.0;
      float h0 = ridgeHeight(vWorldPos.xz, uFreq, uSeed, uAmp);
      float hx = ridgeHeight(vWorldPos.xz + vec2(e, 0.0), uFreq, uSeed, uAmp);
      float hz = ridgeHeight(vWorldPos.xz + vec2(0.0, e), uFreq, uSeed, uAmp);
      vec3 detail = normalize(vec3(-(hx - h0) / e, 1.0, -(hz - h0) / e));
      n = normalize(mix(vec3(0.0, 1.0, 0.0), detail, 0.8));
      rockNoise = fbm4(vWorldPos.xz * uFreq * 6.0 + uSeed * 3.0);
    }

    // --- sunlit snow vs blue shadow, rock in the steep couloirs ---
    float lambert = clamp(dot(n, sunDir), 0.0, 1.0);
    vec3 snow = mix(vec3(0.44, 0.53, 0.69), vec3(1.0, 0.99, 0.965), pow(lambert, 0.62));
    float slope = 1.0 - n.y;
    float rockMask = smoothstep(0.16, 0.4, slope) * (0.45 + 0.55 * rockNoise);
    vec3 body = mix(snow, vec3(0.3, 0.262, 0.228), rockMask * 0.75);

    // --- aerial perspective (per-layer density) ---
    float dist = length(vWorldPos.xz - cameraPos.xz);
    float heightT = clamp((vWorldPos.y - 150.0) / 900.0, 0.0, 1.0);
    vec3 air = mix(hazeColor, mix(hazeColor, zenithColor, 0.5), heightT * 0.45);
    float t = clamp(1.0 - exp(-dist / uHazeDist), 0.0, hazeMax);
    body = mix(body, air, t);

    // warm atmospheric glow on the sun-facing side
    float sun = max(dot(normalize(vWorldPos - cameraPos), sunDir), 0.0);
    body += vec3(0.9, 0.85, 0.75) * pow(sun, 14.0) * 0.06 * (1.0 - t * 0.6);
    gl_FragColor = vec4(body, 1.0);
  }
`;

/** Per-layer knobs: displacement scale + haze density. */
export interface HorizonLayerParams {
  /** Peak height added by the ridged noise (metres). 0 = keep authored shape. */
  amp: number;
  /** Noise frequency (1/m) — wavelength ≈ 1/freq. */
  freq: number;
  /** Offsets the noise field so layers don't repeat. */
  seed: [number, number];
  /** Aerial perspective density (metres). */
  hazeDist: number;
}

/**
 * hazeMax caps how far each layer washes into the sky: the skirt (playable
 * boundary) nearly vanishes, the near Andes keep silhouette contrast, the
 * far Andes sit between.
 */
export function makeHorizonMaterial(
  hazeMax = 0.85,
  layer: HorizonLayerParams = { amp: 0, freq: 1 / 1200, seed: [0, 0], hazeDist: 4200 },
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      hazeColor: { value: HORIZON_COLOR.clone() },
      zenithColor: { value: ZENITH_COLOR.clone() },
      sunDir: { value: SUN_DIR.clone() },
      cameraPos: { value: new THREE.Vector3() },
      hazeMax: { value: hazeMax },
      uAmp: { value: layer.amp },
      uFreq: { value: layer.freq },
      uSeed: { value: new THREE.Vector2(layer.seed[0], layer.seed[1]) },
      uHazeDist: { value: layer.hazeDist },
    },
    fog: false,
    // The camera can sit inside the ring circles (overview camera, summit):
    // windings from the authoring tool must not cull the inner faces.
    side: THREE.DoubleSide,
  });
}

/** Per-frame uniform sync for horizon materials (distance haze anchor). */
export function updateHorizonMaterials(
  materials: readonly THREE.ShaderMaterial[],
  camera: THREE.Camera,
): void {
  for (const material of materials) {
    material.uniforms.cameraPos!.value.copy(camera.position);
  }
}
