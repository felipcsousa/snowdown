import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * Post-processing chain (presentation only; off in `#low`):
 *   scene (HDR, 4× MSAA) → soft bloom (half res) → grade → ACES/sRGB output.
 * The grade pass does, in linear HDR before tone mapping:
 *   - a speed-driven RADIAL blur toward the screen centre (the sense of
 *     velocity; zero below ~40 km/h, capped so the rider stays crisp);
 *   - saturation/contrast lift and a gentle vignette (key-art grade).
 */

const GradeShader = {
  name: 'SnowdownGrade',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uBlur: { value: 0 },
    uCenter: { value: new THREE.Vector2(0.5, 0.56) },
    uSaturation: { value: 1.08 },
    uContrast: { value: 1.05 },
    uVignette: { value: 0.22 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uBlur;
    uniform vec2 uCenter;
    uniform float uSaturation;
    uniform float uContrast;
    uniform float uVignette;
    varying vec2 vUv;
    void main() {
      vec2 toC = uCenter - vUv;
      float r = length(toC);
      // Blur grows toward the edges; the middle (rider) stays sharp.
      float amount = uBlur * smoothstep(0.12, 0.7, r);
      vec3 col = vec3(0.0);
      const int N = 10;
      for (int i = 0; i < N; i++) {
        float t = float(i) / float(N - 1);
        col += texture2D(tDiffuse, vUv + toC * amount * t).rgb;
      }
      col /= float(N);
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);
      // contrast around mid-grey in linear HDR (log-ish pivot)
      col = max(vec3(0.0), (col - 0.18) * uContrast + 0.18);
      float vig = 1.0 - uVignette * smoothstep(0.35, 0.95, length((vUv - 0.5) * vec2(1.25, 1.0)));
      gl_FragColor = vec4(col * vig, 1.0);
    }
  `,
};

// Output dither: ±0.5/255 of deterministic per-pixel noise in display space
// breaks up the 8-bit banding of the sky/snow gradients (no temporal term,
// so nothing flickers; symmetric around zero, so mean colour is unchanged).
const DitherShader = {
  name: 'SnowdownDither',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
      c += (n - 0.5) * (1.0 / 255.0);
      gl_FragColor = vec4(c, 1.0);
    }
  `,
};

/** Radial blur strength (UV fraction) by speed (km/h). */
export function radialBlurForSpeed(speedKmh: number): number {
  const t = Math.min(1, Math.max(0, (speedKmh - 40) / 60));
  return t * t * (3 - 2 * t) * 0.04;
}

export class PostFX {
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly bloom: UnrealBloomPass;
  private readonly grade: ShaderPass;
  private readonly dither: ShaderPass;
  private blur = 0;

  constructor(
    private readonly gl: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
  ) {
    const size = gl.getSize(new THREE.Vector2());
    // Retina already supersamples: 2× MSAA there, 4× on 1× displays.
    const target = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      samples: window.devicePixelRatio >= 1.5 ? 2 : 4,
    });
    this.composer = new EffectComposer(gl, target);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);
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
    this.bloom.resolution.set((width * pixelRatio) / 2, (height * pixelRatio) / 2);
  }

  render(camera: THREE.Camera, dtSec: number, speedKmh: number): void {
    this.renderPass.camera = camera;
    const target = radialBlurForSpeed(speedKmh);
    this.blur += (target - this.blur) * Math.min(1, dtSec * 4);
    this.grade.uniforms.uBlur!.value = this.blur;
    this.composer.render(dtSec);
  }

  dispose(): void {
    this.composer.dispose();
    this.bloom.dispose();
    this.grade.dispose();
    this.dither.dispose();
  }
}
