import * as THREE from 'three';
import {
  HELIPAD_RADIUS_M,
  type Helipad,
} from '../../../simulation/mountain/pinepeak/pinepeakInstructors';
import { isMobileTier } from '../../quality';
import { PROP_SCALE } from './pinepeakScale';

/**
 * The helipad on the plaza and the heliski helicopter parked on it
 * (tools/blender/build_helicopter.py → helicopter.glb: `HELI_BODY` and
 * `HELI_ROTOR`, origin on the ground under the mast, nose on +Z). The pad is
 * drawn at once; the helicopter lands on it when its model has loaded, its
 * rotor turning over slowly — the machine that takes you up is waiting.
 */
export interface HelipadVisuals {
  group: THREE.Group;
  setModel(template: THREE.Object3D): void;
  update(camera: THREE.Camera): void;
  dispose(): void;
}

/** Packed, shovelled snow: darker than the plaza around it. */
const PAD_COLOR = 0x5b6b7c;
const MARK_COLOR = 0xf4f1e6;
/** Lift over the snow (m): clear of z-fighting, below a boot's sole. */
const PAD_LIFT_M = 0.035;
/** The machine is drawn inside this distance (m), and casts a shadow inside
 *  the second: nineteen thousand triangles are not for a dot seen from the
 *  summit, two kilometres up. */
const DRAW_WITHIN_M = isMobileTier() ? 350 : 900;
const SHADOW_WITHIN_M = 160;
/** Rotor at idle (rad/s). */
const ROTOR_IDLE_RAD_S = 2.4;

export function buildHelipad(pad: Helipad): HelipadVisuals {
  const group = new THREE.Group();
  group.name = 'pinepeak-helipad';
  group.position.set(pad.position.x, pad.position.y, pad.position.z);
  group.rotation.y = pad.yaw;
  const disposables: Array<{ dispose(): void }> = [];

  const flat = (geometry: THREE.BufferGeometry, color: number, lift: number): void => {
    geometry.rotateX(-Math.PI / 2);
    const material = new THREE.MeshStandardMaterial({
      color,
      roughness: 1,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.y = lift;
    mesh.receiveShadow = true;
    group.add(mesh);
    disposables.push(geometry, material);
  };
  const r = HELIPAD_RADIUS_M;
  flat(new THREE.CircleGeometry(r, 48), PAD_COLOR, PAD_LIFT_M);
  flat(new THREE.RingGeometry(r - 0.75, r - 0.3, 48), MARK_COLOR, PAD_LIFT_M + 0.01);
  // The H, read from the nose's side.
  const bar = (w: number, d: number, x: number): THREE.BufferGeometry =>
    new THREE.PlaneGeometry(w, d).translate(x, 0, 0);
  flat(bar(0.7, 4.4, -1.5), MARK_COLOR, PAD_LIFT_M + 0.01);
  flat(bar(0.7, 4.4, 1.5), MARK_COLOR, PAD_LIFT_M + 0.01);
  flat(bar(3.0, 0.7, 0), MARK_COLOR, PAD_LIFT_M + 0.01);

  let rotor: THREE.Object3D | null = null;
  let model: THREE.Object3D | null = null;
  const meshes: THREE.Mesh[] = [];
  let shadows = true;
  const at = new THREE.Vector3();
  let last = performance.now();
  return {
    group,
    setModel(template) {
      if (model) return;
      const parked = template.clone(true);
      parked.scale.setScalar(PROP_SCALE);
      parked.position.y = PAD_LIFT_M;
      parked.traverse((o) => {
        if (o.name === 'HELI_ROTOR') rotor = o;
        if (!(o instanceof THREE.Mesh)) return;
        o.castShadow = true;
        o.receiveShadow = true;
        meshes.push(o);
      });
      group.add(parked);
      model = parked;
    },
    update(camera) {
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!model) return;
      const dist = camera.getWorldPosition(at).distanceTo(group.position);
      model.visible = dist < DRAW_WITHIN_M;
      if (!model.visible) return;
      const cast = dist < SHADOW_WITHIN_M;
      if (cast !== shadows) {
        shadows = cast;
        for (const mesh of meshes) mesh.castShadow = cast;
      }
      if (rotor) rotor.rotation.y += dt * ROTOR_IDLE_RAD_S;
    },
    dispose() {
      for (const d of disposables) d.dispose();
      group.removeFromParent();
    },
  };
}
