import * as THREE from 'three';

/**
 * High-altitude alpine sky (P10, dream-loop fidelity pass): saturated cobalt
 * gradient dome + hot sun disc with layered warm glow, plus an environment
 * map generated from the same clean gradient so snow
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
// r38: sun lowered (y 0.55 -> 0.34) — shadows stretch ~1.8x farther across
// the slope, matching the reference's long morning light.
export const SUN_DIR = new THREE.Vector3(-0.4, 0.34, 0.72).normalize();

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

    // Keep the gradient clean; the separate low-poly cloud field supplies
    // discrete white shapes without azimuth-aligned procedural streaks.

    // Sun: hot disc + tight bloom + wide warm haze toward the sun side.
    float sun = max(dot(normalize(vDir), sunDir), 0.0);
    color += vec3(1.0, 0.97, 0.9) * pow(sun, 1400.0) * 5.0;
    color += vec3(1.0, 0.9, 0.72) * pow(sun, 70.0) * 0.7;
    color += vec3(1.0, 0.85, 0.62) * pow(sun, 5.0) * 0.13;

    // Decorative morning glow, fixed top-left of the downhill view (target
    // composition). Pure sky art — the physical sun/lighting stays on sunDir.
    vec3 decoDir = normalize(vec3(-0.42, 0.3, -0.82));
    float deco = max(dot(normalize(vDir), decoDir), 0.0);
    color += vec3(1.0, 0.98, 0.92) * pow(deco, 1100.0) * 3.4;
    color += vec3(1.0, 0.96, 0.88) * pow(deco, 90.0) * 0.4;
    color += vec3(1.0, 0.94, 0.85) * pow(deco, 8.0) * 0.1;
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
    follow(camera: THREE.Camera): void {
      mesh.position.set(camera.position.x, 0, camera.position.z);
    },
    dispose(): void {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.removeFromParent();
    },
  };
}
