/**
 * Shared GLSL chunks injected into the custom shaders (sky dome, horizon
 * massifs). Keep these byte-stable: the fields they generate must not
 * correlate across shaders that layer on top of each other, so every shader
 * keeps its OWN fbm (different lacunarity/offset) on top of this noise.
 */

/** Cheap deterministic 2D value noise (hash + smooth interpolation). */
export const NOISE_2D_GLSL = /* glsl */ `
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
`;
