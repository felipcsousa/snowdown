import * as THREE from 'three';

/**
 * Soft contact shadow under the rider (presentation only). The sun's shadow
 * map spends ~6 texels per metre over the whole slope, so the board's own
 * shadow lands as a faint smear: this decal is what pins the rider to the
 * snow, and in the air it marks where they will come down.
 *
 * One quad, no texture: an analytic ellipse in the fragment shader, tinted
 * like the snow's sky-lit shade and laid on the ground plane.
 */

/** Ellipse semi-axes on the snow (m): along the board, across it. */
const LENGTH_M = 1.5;
const WIDTH_M = 1.0;
/** Clearance over the surface (m): above the trail ribbon's 2 cm. */
const LIFT_M = 0.035;
/** Height (m) at which the airborne shadow has fully thinned out. */
const FADE_HEIGHT_M = 14;

/** Opacity and spread of the decal for a height above the snow (m). */
export function contactShadowShape(heightM: number): { opacity: number; scale: number } {
  const h = Math.max(0, heightM);
  const t = Math.min(1, h / FADE_HEIGHT_M);
  // Grounded: tight and dark. Rising: wider and lighter, never quite gone
  // inside the fade range so a big air still has a landing mark.
  return { opacity: 0.42 * (1 - t) ** 1.5 + 0.08 * (1 - t), scale: 1 + Math.min(h, 8) * 0.14 };
}

export class ContactShadow {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly forward = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly basis = new THREE.Matrix4();

  constructor() {
    const geometry = new THREE.PlaneGeometry(2, 2);
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      uniforms: {
        uColor: { value: new THREE.Color(0x3d5488) },
        uOpacity: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv * 2.0 - 1.0;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          float r = length(vUv);
          float a = uOpacity * (1.0 - smoothstep(0.3, 1.0, r));
          if (a < 0.004) discard;
          gl_FragColor = vec4(uColor, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.name = 'rider-contact-shadow';
    this.mesh.matrixAutoUpdate = false;
    this.mesh.frustumCulled = false;
    // After the trail ribbon (1): the shadow darkens the fresh track too.
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
  }

  /**
   * @param ground point on the snow under the rider
   * @param normal surface normal there (unit)
   * @param boardForward board nose direction (unit; flattened onto the snow)
   * @param heightM rider height above `ground`
   */
  update(
    ground: THREE.Vector3,
    normal: THREE.Vector3,
    boardForward: THREE.Vector3,
    heightM: number,
    visible: boolean,
  ): void {
    const shape = contactShadowShape(heightM);
    if (!visible || shape.opacity < 0.01) {
      this.mesh.visible = false;
      return;
    }
    this.up.copy(normal);
    this.forward.copy(boardForward).addScaledVector(this.up, -boardForward.dot(this.up));
    if (this.forward.lengthSq() < 1e-6) this.forward.set(0, 0, -1);
    this.forward.normalize();
    this.side.crossVectors(this.up, this.forward).normalize();
    // Plane local X → board length, local Y → across, local Z → off the snow.
    this.basis.makeBasis(
      this.forward.multiplyScalar(LENGTH_M * shape.scale),
      this.side.multiplyScalar(WIDTH_M * shape.scale),
      this.up,
    );
    this.basis.setPosition(
      ground.x + normal.x * LIFT_M,
      ground.y + normal.y * LIFT_M,
      ground.z + normal.z * LIFT_M,
    );
    this.mesh.matrix.copy(this.basis);
    this.mesh.matrixWorldNeedsUpdate = true;
    this.material.uniforms.uOpacity!.value = shape.opacity;
    this.mesh.visible = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.mesh.removeFromParent();
  }
}
