import * as THREE from 'three';
import type { Vec3 } from '../../simulation/state/Vec3';
import { PLAYER_CAPSULE } from '../../simulation/config';

/** Per-helper toggles (keys 1–8 in DebugControls). */
export interface DebugGizmoToggles {
  surfaceNormal: boolean;
  velocity: boolean;
  forward: boolean;
  lateral: boolean;
  groundRay: boolean;
  collider: boolean;
  centerOfMass: boolean;
  steering: boolean;
}

export function createGizmoToggles(all = false): DebugGizmoToggles {
  return {
    surfaceNormal: all,
    velocity: all,
    forward: all,
    lateral: all,
    groundRay: all,
    collider: all,
    centerOfMass: all,
    steering: all,
  };
}

/** Data assembled by GameApp from sim state + latest input; render-only. */
export interface DebugGizmoData {
  position: Vec3;
  velocity: Vec3;
  /** null while airborne with no prior contact. */
  groundNormal: Vec3 | null;
  forward: Vec3;
  lateral: Vec3;
  steering: Vec3 | null;
}

type ArrowKey = 'surfaceNormal' | 'velocity' | 'forward' | 'lateral' | 'steering';

const ARROW_KEYS: readonly ArrowKey[] = [
  'surfaceNormal',
  'velocity',
  'forward',
  'lateral',
  'steering',
];

interface DebugArrow {
  helper: THREE.ArrowHelper;
  minLen: number;
  visible: (data: DebugGizmoData, vec: Vec3) => boolean;
}

const GIZMO_KEYS: readonly (keyof DebugGizmoToggles)[] = [
  'surfaceNormal',
  'velocity',
  'forward',
  'lateral',
  'groundRay',
  'collider',
  'centerOfMass',
  'steering',
];

export function gizmoToggleKeys(): readonly (keyof DebugGizmoToggles)[] {
  return GIZMO_KEYS;
}

/**
 * Debug rendering helpers (surface normal, velocity, board axes, ground ray,
 * collider, COM, desired steering). Pure visualization: reads state handed to
 * it, owns no gameplay data, and is fully toggleable.
 */
export class DebugGizmos {
  readonly group = new THREE.Group();

  private enabled = false;
  private toggles: DebugGizmoToggles = createGizmoToggles();

  private readonly arrows: Record<ArrowKey, DebugArrow>;
  private readonly groundRay: THREE.Line;
  private readonly collider: THREE.Mesh;
  private readonly centerOfMass: THREE.Mesh;
  private readonly tmp = new THREE.Vector3();
  private readonly rayPoints: Float32Array;

  constructor() {
    this.group.name = 'debug-gizmos';
    this.group.visible = false;
    this.group.renderOrder = 999;

    const makeArrow = (
      color: number,
      minLen: number,
      visible: DebugArrow['visible'],
    ): DebugArrow => {
      const helper = new THREE.ArrowHelper(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(),
        minLen,
        color,
        Math.max(0.14, minLen * 0.2),
        Math.max(0.07, minLen * 0.1),
      );
      this.group.add(helper);
      return { helper, minLen, visible };
    };

    this.arrows = {
      surfaceNormal: makeArrow(0x51cf66, 1.2, (d) => d.groundNormal !== null),
      velocity: makeArrow(0xffd43b, 0.3, (d, v) =>
        v.x * v.x + v.y * v.y + v.z * v.z > 1e-6 ? true : false,
      ),
      forward: makeArrow(0x4dabf7, 1.2, () => true),
      lateral: makeArrow(0xf06595, 1.0, () => true),
      steering: makeArrow(0xff922b, 0.5, (d) => d.steering !== null),
    };

    this.rayPoints = new Float32Array(6);
    const rayGeometry = new THREE.BufferGeometry();
    rayGeometry.setAttribute('position', new THREE.BufferAttribute(this.rayPoints, 3));
    // The ray tail follows the rider every update — a per-frame
    // computeBoundingSphere is wasted work on a debug-only helper, so park a
    // huge sphere (same trick as SnowSpray) and never recompute.
    rayGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
    this.groundRay = new THREE.Line(
      rayGeometry,
      new THREE.LineBasicMaterial({ color: 0xbcc7d4, transparent: true, opacity: 0.8 }),
    );
    this.groundRay.renderOrder = 999;
    this.group.add(this.groundRay);

    this.collider = new THREE.Mesh(
      new THREE.CapsuleGeometry(PLAYER_CAPSULE.radius, PLAYER_CAPSULE.halfHeight * 2, 4, 12),
      new THREE.MeshBasicMaterial({
        color: 0x66d9e8,
        wireframe: true,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      }),
    );
    this.collider.renderOrder = 999;
    this.group.add(this.collider);

    this.centerOfMass = new THREE.Mesh(
      new THREE.SphereGeometry(0.07, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0xff6b6b, depthTest: false, transparent: true }),
    );
    this.centerOfMass.renderOrder = 1000;
    this.group.add(this.centerOfMass);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.refreshVisibility();
  }

  setToggles(toggles: Readonly<DebugGizmoToggles>): void {
    this.toggles = { ...toggles };
    this.refreshVisibility();
  }

  /** Updates transforms from fresh data. Call before rendering. */
  update(data: DebugGizmoData): void {
    if (!this.enabled) return;

    for (const key of ARROW_KEYS) {
      const arrow = this.arrows[key];
      let vec: Vec3;
      if (key === 'surfaceNormal') {
        if (!data.groundNormal) continue;
        vec = data.groundNormal;
      } else if (key === 'steering') {
        if (!data.steering) continue;
        vec = data.steering;
      } else if (key === 'velocity') {
        vec = data.velocity;
      } else if (key === 'forward') {
        vec = data.forward;
      } else {
        vec = data.lateral;
      }

      const length = Math.max(arrow.minLen, Math.hypot(vec.x, vec.y, vec.z));
      arrow.helper.position.set(data.position.x, data.position.y, data.position.z);
      arrow.helper.setDirection(this.tmp.set(vec.x, vec.y, vec.z).normalize());
      arrow.helper.setLength(length, Math.max(0.14, length * 0.2), Math.max(0.07, length * 0.1));
    }

    this.rayPoints[0] = data.position.x;
    this.rayPoints[1] = data.position.y;
    this.rayPoints[2] = data.position.z;
    this.rayPoints[3] = data.position.x;
    this.rayPoints[4] = data.position.y - (PLAYER_CAPSULE.halfHeight + PLAYER_CAPSULE.radius + 0.2);
    this.rayPoints[5] = data.position.z;
    (this.groundRay.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;

    this.collider.position.set(data.position.x, data.position.y, data.position.z);
    this.centerOfMass.position.set(data.position.x, data.position.y, data.position.z);

    this.refreshVisibility(data);
  }

  dispose(): void {
    this.group.traverse((child) => {
      if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    });
    this.group.removeFromParent();
  }

  private refreshVisibility(data?: DebugGizmoData): void {
    this.group.visible = this.enabled;
    if (!this.enabled) return;

    for (const key of ARROW_KEYS) {
      const arrow = this.arrows[key];
      let on = this.toggles[key];
      if (on && data) on = arrow.visible(data, data.velocity);
      arrow.helper.visible = on;
    }
    this.groundRay.visible = this.toggles.groundRay;
    this.collider.visible = this.toggles.collider;
    this.centerOfMass.visible = this.toggles.centerOfMass;
  }
}
