import * as THREE from 'three';

/**
 * High-altitude alpine sky (P10): gradient dome + soft sun glow, plus an
 * environment map generated from the same gradient so snow picks up sky
 * response at grazing angles. Fog/horizon colors are shared with the
 * Renderer (HORIZON_COLOR).
 */

export const ZENITH_COLOR = new THREE.Color(0x35699f);
export const HORIZON_COLOR = new THREE.Color(0xd7e5f2);
export const SUN_DIR = new THREE.Vector3(0.42, 0.68, -0.6).normalize();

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
  uniform vec3 horizon;
  uniform vec3 sunDir;
  void main() {
    float h = clamp(vDir.y, -1.0, 1.0);
    float t = pow(1.0 - clamp(h, 0.0, 1.0), 2.6);
    vec3 color = mix(zenith, horizon, t);
    if (h < 0.0) {
      color = mix(horizon, horizon * 0.92, clamp(-h * 3.0, 0.0, 1.0));
    }
    float sun = max(dot(normalize(vDir), sunDir), 0.0);
    color += vec3(1.0, 0.93, 0.8) * (pow(sun, 900.0) * 1.2 + pow(sun, 22.0) * 0.16);
    gl_FragColor = vec4(color, 1.0);
  }
`;

export interface Sky {
  mesh: THREE.Mesh;
  /** Keeps the dome centered on the camera and in front of everything. */
  follow(camera: THREE.Camera): void;
  dispose(): void;
}

function domeGeometry(): THREE.SphereGeometry {
  // Inside the chase camera far plane (9000) so the dome never clips.
  return new THREE.SphereGeometry(8000, 32, 18);
}

function domeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      zenith: { value: ZENITH_COLOR.clone() },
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
