import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * Post-processing (presentation only), in two chains:
 *
 *   full — scene (HDR, MSAA) → soft bloom (half res) → grade → ACES/sRGB
 *          output → dither. Desktop, quality "Alta".
 *   lite — scene (HDR, MSAA) → ONE pass that grades, tone-maps, encodes and
 *          dithers. Phones and quality "Desempenho": the picture gets the
 *          same colour treatment for one full-screen draw, with no bloom
 *          and no speed blur.
 *
 * The grade, in linear HDR before tone mapping, is shared by both:
 *   - a touch of unsharp masking (the adaptive resolution softens the image);
 *   - a speed-driven RADIAL blur toward the screen centre (full chain only);
 *   - split toning from the time of day: shade leans cool, light leans warm;
 *   - saturation/contrast lift and a gentle vignette (key-art grade);
 *   - a sun glare: a warm veil around the sun while its disc is actually in
 *     the frame (read from the rendered image, so a ridge in front of the
 *     sun switches it off by itself).
 */

/** Colour treatment of a frame (see TimeOfDay.grade). */
export interface GradeTone {
  /** Multipliers for the darkest and the brightest parts of the image. */
  shadow: readonly [number, number, number];
  highlight: readonly [number, number, number];
}

const GRADE_UNIFORMS_GLSL = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform vec2 uTexel;
  uniform float uSharpen;
  uniform float uSaturation;
  uniform float uContrast;
  uniform float uVignette;
  uniform vec3 uShadowTint;
  uniform vec3 uHighlightTint;
  uniform vec3 uSun; // xy: sun on screen (uv), z: 1 when it is in front of the lens
  uniform float uAspect;
  varying vec2 vUv;

  float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

  // One tap plus four neighbours: the centre minus their mean, added back.
  vec3 sharpened(vec2 uv) {
    vec3 c = texture2D(tDiffuse, uv).rgb;
    if (uSharpen <= 0.0) return c;
    vec3 around = texture2D(tDiffuse, uv + vec2(uTexel.x, 0.0)).rgb
                + texture2D(tDiffuse, uv - vec2(uTexel.x, 0.0)).rgb
                + texture2D(tDiffuse, uv + vec2(0.0, uTexel.y)).rgb
                + texture2D(tDiffuse, uv - vec2(0.0, uTexel.y)).rgb;
    vec3 detail = c - around * 0.25;
    // Clamped: a sun glint next to shade must not ring.
    return max(vec3(0.0), c + clamp(detail, -0.25, 0.25) * uSharpen);
  }

  vec3 grade(vec3 col) {
    float l = luma(col);
    // Split toning on a compressed luminance (sunlit snow sits at 1–3 linear).
    float t = smoothstep(0.08, 0.75, l / (1.0 + l));
    col *= mix(uShadowTint, uHighlightTint, t);
    col = mix(vec3(luma(col)), col, uSaturation);
    // contrast around mid-grey in linear HDR (log-ish pivot)
    col = max(vec3(0.0), (col - 0.18) * uContrast + 0.18);
    // Sun glare: only while the disc itself (HDR, well above snow) is in view.
    if (uSun.z > 0.5 && uSun.x > -0.1 && uSun.x < 1.1 && uSun.y > -0.1 && uSun.y < 1.1) {
      float seen = smoothstep(2.5, 6.0, luma(texture2D(tDiffuse, clamp(uSun.xy, 0.0, 1.0)).rgb));
      vec2 d = (vUv - uSun.xy) * vec2(uAspect, 1.0);
      float r2 = dot(d, d);
      col += vec3(1.0, 0.92, 0.78) * seen * (0.5 * exp(-r2 * 14.0) + 0.16 * exp(-r2 * 2.2));
    }
    float vig = 1.0 - uVignette * smoothstep(0.35, 0.95, length((vUv - 0.5) * vec2(1.25, 1.0)));
    return col * vig;
  }
`;

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const DITHER_GLSL = /* glsl */ `
  // ±0.5/255 of deterministic per-pixel noise in display space breaks up the
  // 8-bit banding of the sky/snow gradients (no temporal term, so nothing
  // flickers; symmetric around zero, so mean colour is unchanged).
  vec3 dithered(vec3 c) {
    float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
    return c + (n - 0.5) * (1.0 / 255.0);
  }
`;

function gradeUniforms(): Record<string, THREE.IUniform> {
  return {
    tDiffuse: { value: null as THREE.Texture | null },
    uTexel: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
    uSharpen: { value: 0.35 },
    uSaturation: { value: 1.08 },
    uContrast: { value: 1.05 },
    uVignette: { value: 0.22 },
    uShadowTint: { value: new THREE.Vector3(1, 1, 1) },
    uHighlightTint: { value: new THREE.Vector3(1, 1, 1) },
    uSun: { value: new THREE.Vector3(0.5, 0.5, 0) },
    uAspect: { value: 16 / 9 },
  };
}

const GradeShader = {
  name: 'SnowdownGrade',
  uniforms: {
    ...gradeUniforms(),
    uBlur: { value: 0 },
    uCenter: { value: new THREE.Vector2(0.5, 0.56) },
  },
  vertexShader: VERTEX,
  fragmentShader: /* glsl */ `
    ${GRADE_UNIFORMS_GLSL}
    uniform float uBlur;
    uniform vec2 uCenter;
    void main() {
      vec2 toC = uCenter - vUv;
      float r = length(toC);
      // Blur grows toward the edges; the middle (rider) stays sharp.
      float amount = uBlur * smoothstep(0.12, 0.7, r);
      vec3 col;
      // Below ~40 km/h (and always in the sharp middle) one tap is the image.
      if (amount < 0.0004) {
        col = sharpened(vUv);
      } else {
        col = vec3(0.0);
        const int N = 10;
        for (int i = 0; i < N; i++) {
          float t = float(i) / float(N - 1);
          col += texture2D(tDiffuse, vUv + toC * amount * t).rgb;
        }
        col /= float(N);
      }
      gl_FragColor = vec4(grade(col), 1.0);
    }
  `,
};

const DitherShader = {
  name: 'SnowdownDither',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
  },
  vertexShader: VERTEX,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    ${DITHER_GLSL}
    void main() {
      gl_FragColor = vec4(dithered(texture2D(tDiffuse, vUv).rgb), 1.0);
    }
  `,
};

/** The whole lite chain after the scene: grade → ACES → sRGB → dither. */
const LiteShader = {
  name: 'SnowdownLite',
  uniforms: gradeUniforms(),
  vertexShader: VERTEX,
  // Drawn straight to the screen, so the renderer's own tone mapping (ACES,
  // its exposure) and output encoding apply through the stock chunks.
  fragmentShader: /* glsl */ `
    ${GRADE_UNIFORMS_GLSL}
    ${DITHER_GLSL}
    void main() {
      gl_FragColor = vec4(grade(sharpened(vUv)), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor.rgb = dithered(gl_FragColor.rgb);
    }
  `,
};

/** Radial blur strength (UV fraction) by speed (km/h). */
export function radialBlurForSpeed(speedKmh: number): number {
  const t = Math.min(1, Math.max(0, (speedKmh - 40) / 60));
  return t * t * (3 - 2 * t) * 0.04;
}

/** The HDR scene target needs a float colour buffer. */
export function supportsPostFX(gl: THREE.WebGLRenderer): boolean {
  return (
    gl.extensions.has('EXT_color_buffer_float') || gl.extensions.has('EXT_color_buffer_half_float')
  );
}

export class PostFX {
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly bloom: UnrealBloomPass | null = null;
  /** The pass that carries the grade uniforms (full: grade; lite: the one pass). */
  private readonly grade: ShaderPass;
  private readonly dither: ShaderPass | null = null;
  private readonly sunWorld = new THREE.Vector3(0, 1, 0);
  private readonly sunProbe = new THREE.Vector3();
  private blur = 0;

  constructor(
    gl: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    private readonly mode: 'full' | 'lite',
  ) {
    const size = gl.getSize(new THREE.Vector2());
    // Retina already supersamples: 2× MSAA there, 4× on 1× displays.
    const target = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      samples: mode === 'lite' || window.devicePixelRatio >= 1.5 ? 2 : 4,
    });
    this.composer = new EffectComposer(gl, target);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);
    if (mode === 'lite') {
      this.grade = new ShaderPass(LiteShader);
      this.composer.addPass(this.grade);
      return;
    }
    // Threshold in linear HDR (before ACES): sunlit snow sits ~2–3, so only
    // the sun disc, glints and hot highlights (> 4) bloom.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.35, 0.5, 4.0);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());
    this.dither = new ShaderPass(DitherShader);
    this.composer.addPass(this.dither);
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.bloom?.resolution.set((width * pixelRatio) / 2, (height * pixelRatio) / 2);
    const u = this.grade.uniforms;
    (u.uTexel!.value as THREE.Vector2).set(1 / (width * pixelRatio), 1 / (height * pixelRatio));
    u.uAspect!.value = width / height;
  }

  /** Time of day: where the sun is and how the image is toned. */
  setTone(tone: GradeTone, sunDir: THREE.Vector3): void {
    const u = this.grade.uniforms;
    (u.uShadowTint!.value as THREE.Vector3).fromArray(tone.shadow);
    (u.uHighlightTint!.value as THREE.Vector3).fromArray(tone.highlight);
    this.sunWorld.copy(sunDir).normalize();
  }

  render(camera: THREE.Camera, dtSec: number, speedKmh: number): void {
    this.renderPass.camera = camera;
    const u = this.grade.uniforms;
    if (this.mode === 'full') {
      const target = radialBlurForSpeed(speedKmh);
      this.blur += (target - this.blur) * Math.min(1, dtSec * 4);
      u.uBlur!.value = this.blur;
    }
    // The sun is a direction: project a point far along it from the lens.
    const p = this.sunProbe.copy(this.sunWorld).multiplyScalar(5000).add(camera.position);
    p.project(camera);
    (u.uSun!.value as THREE.Vector3).set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5, p.z < 1 ? 1 : 0);
    this.composer.render(dtSec);
  }

  dispose(): void {
    this.composer.dispose();
    this.bloom?.dispose();
    this.grade.dispose();
    this.dither?.dispose();
  }
}
