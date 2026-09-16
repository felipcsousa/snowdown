import * as THREE from 'three';

/**
 * High-altitude alpine sky (P10, dream-loop fidelity pass): saturated cobalt
 * gradient dome + hot sun disc with layered warm glow, thin drifting cirrus
 * streaks, plus an environment map generated from the same gradient so snow
 * picks up sky response at grazing angles. Fog/horizon colors are shared with
 * the Renderer (HORIZON_COLOR).
 */

export const ZENITH_COLOR = new THREE.Color(0x2e6fd0);
export const MID_COLOR = new THREE.Color(0x5f9ceb);
export const HORIZON_COLOR = new THREE.Color(0xdcebf7);
// Sun behind the chase camera (downhill view looks toward −Z, the sun toward
// +Z with a west tilt like the reference shot): the rider's back reads sunlit
// orange, near slopes stay lit, and shadows drape down-slope toward the
// camera. Elevation ≈ 33° keeps the raking light that models corduroy.
export const SUN_DIR = new THREE.Vector3(-0.4, 0.55, 0.72).normalize();

const VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const FRAGMENT = /* glsl */ `
  varying vec3 vDir;
  uniform vec3 zenith;
  uniform vec3 mid;
  uniform vec3 horizon;
  uniform vec3 sunDir;
  uniform float uTime;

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

  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.55;
    for (int k = 0; k < 4; k++) {
      v += amp * vnoise(p);
      p = p * 2.17 + vec2(11.7, 5.3);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    float h = clamp(vDir.y, -1.0, 1.0);
    // Two-stage falloff: deep cobalt overhead that holds its saturation down
    // to ~25°, then rolls into the pale horizon band.
    float t = pow(1.0 - clamp(h, 0.0, 1.0), 3.1);
    vec3 color = mix(zenith, mid, smoothstep(0.0, 0.55, t));
    color = mix(color, horizon, smoothstep(0.38, 1.0, t));
    if (h < 0.0) {
      color = mix(horizon, horizon * 0.94, clamp(-h * 3.0, 0.0, 1.0));
    }

    // Thin cirrus: fine streaks stretched along the azimuth band, fading in
    // above the ridge line and dissolving well before the zenith. Higher
    // azimuth frequency + lower contrast than the first pass — the previous
    // 2.6-cycle field read as giant fabric folds across the top of the frame.
    if (h > 0.04) {
      float az = atan(vDir.x, vDir.z);
      vec2 cp = vec2(az * 7.0, (h - 0.04) * 30.0);
      float streak = fbm(cp * vec2(0.42, 3.0) + vec2(uTime * 0.004, 0.0));
      float band = smoothstep(0.55, 0.8, streak);
      band *= smoothstep(0.04, 0.15, h) * (1.0 - smoothstep(0.36, 0.68, h));
      color = mix(color, vec3(1.0, 0.99, 0.96), band * 0.14);
    }

    // Sun: hot disc + tight bloom + wide warm haze toward the sun side.
    float sun = max(dot(normalize(vDir), sunDir), 0.0);
    color += vec3(1.0, 0.97, 0.9) * pow(sun, 1400.0) * 5.0;
    color += vec3(1.0, 0.9, 0.72) * pow(sun, 70.0) * 0.7;
    color += vec3(1.0, 0.85, 0.62) * pow(sun, 5.0) * 0.13;
    gl_FragColor = vec4(color, 1.0);
  }
`;

export interface Sky {
  mesh: THREE.Mesh;
  /** Keeps the dome centered on the camera and in front of everything. */
  follow(camera: THREE.Camera, elapsedSec?: number): void;
  dispose(): void;
}

function domeGeometry(): THREE.SphereGeometry {
  // Inside the chase camera far plane (9000) so the dome never clips.
  return new THREE.SphereGeometry(8000, 48, 24);
}

function domeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      zenith: { value: ZENITH_COLOR.clone() },
      mid: { value: MID_COLOR.clone() },
      horizon: { value: HORIZON_COLOR.clone() },
      sunDir: { value: SUN_DIR.clone() },
      uTime: { value: 0 },
    },
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
}

/** Adds the sky dome to the scene and returns a handle for per-frame follow. */
export function addSky(scene: THREE.Scene, renderer: THREE.WebGLRenderer): Sky {
  const mesh = new THREE.Mesh(domeGeometry(), domeMaterial());
  mesh.name = 'sky-dome';
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  scene.add(mesh);

  // Environment: the same gradient, radiance-processed once at startup.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(domeGeometry(), domeMaterial()));
  scene.environment = pmrem.fromScene(envScene, 0.02).texture;
  pmrem.dispose();
  envScene.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      object.geometry.dispose();
      (object.material as THREE.Material).dispose();
    }
  });

  return {
    mesh,
    follow(camera: THREE.Camera, elapsedSec = 0): void {
      mesh.position.set(camera.position.x, 0, camera.position.z);
      const material = mesh.material as THREE.ShaderMaterial;
      material.uniforms.uTime!.value = elapsedSec;
    },
    dispose(): void {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.removeFromParent();
    },
  };
}
