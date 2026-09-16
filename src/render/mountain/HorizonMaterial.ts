import * as THREE from 'three';
import { HORIZON_COLOR, SUN_DIR, ZENITH_COLOR } from '../SkyDome';

/**
 * Horizon material (P10): non-collidable horizon geometry (skirt, distant
 * Andes rings) shaded by distance into the horizon haze. No lighting, no
 * fog dependency — the haze mix IS the atmospheric perspective, so the
 * rings read as pale blue Andean silhouettes from any elevation.
 */

const VERTEX = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  varying vec3 vWorldPos;
  uniform vec3 hazeColor;
  uniform vec3 zenithColor;
  uniform vec3 sunDir;
  uniform vec3 cameraPos;
  uniform float hazeMax;

  void main() {
    float dist = length(vWorldPos.xz - cameraPos.xz);
    // Height above the haze: ridges keep a whisper of form in their tops.
    float heightT = clamp((vWorldPos.y - 150.0) / 900.0, 0.0, 1.0);
    vec3 air = mix(hazeColor, mix(hazeColor, zenithColor, 0.5), heightT * 0.45);
    float t = clamp(1.0 - exp(-dist / 4200.0), 0.0, hazeMax);
    vec3 body = mix(vec3(0.44, 0.5, 0.6), air, t);
    float sun = max(dot(normalize(vWorldPos - cameraPos), sunDir), 0.0);
    body += vec3(0.9, 0.85, 0.75) * pow(sun, 14.0) * 0.05;
    gl_FragColor = vec4(body, 1.0);
  }
`;

/**
 * hazeMax caps how far each layer washes into the sky: the skirt (playable
 * boundary) nearly vanishes, the near Andes keep silhouette contrast, the
 * far Andes sit between.
 */
export function makeHorizonMaterial(hazeMax = 0.85): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      hazeColor: { value: HORIZON_COLOR.clone() },
      zenithColor: { value: ZENITH_COLOR.clone() },
      sunDir: { value: SUN_DIR.clone() },
      cameraPos: { value: new THREE.Vector3() },
      hazeMax: { value: hazeMax },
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
