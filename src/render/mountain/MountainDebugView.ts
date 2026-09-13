import * as THREE from 'three';
import type { MountainDefinition } from '../../simulation/mountain/MountainDefinition';

/**
 * Debug overlay in the world (P7 §26): piste centerlines + width edges,
 * region rings, lift path and boarding/exit markers. F2 toggles.
 */
const DIFFICULTY_LINE: Record<string, number> = {
  green: 0x51cf66,
  blue: 0x4dabf7,
  red: 0xff6b6b,
  black: 0x111111,
};

const REGION_COLOR: Record<string, number> = {
  'run-start': 0x51cf66,
  'run-finish': 0xffd43b,
  'lift-boarding': 0x22b8cf,
};

const LIFT_COLOR = 0xff922b;

/** Densifica a polilinha e eleva levemente sobre a superfície. */
function pointsAlong(
  points: ReadonlyArray<{ x: number; y: number; z: number }>,
  lift: number,
): Array<{ x: number; y: number; z: number }> {
  const out: Array<{ x: number; y: number; z: number }> = [];
  for (const point of points) {
    out.push({ x: point.x, y: point.y + lift, z: point.z });
  }
  return out;
}

export class MountainDebugView {
  readonly group = new THREE.Group();
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];

  constructor(definition: MountainDefinition) {
    this.group.name = 'mountain-debug';
    this.group.visible = false;
    this.group.renderOrder = 999;

    for (const piste of definition.pistes) {
      const color = DIFFICULTY_LINE[piste.difficulty] ?? 0xffffff;
      this.addLine(pointsAlong(piste.centerline, 0.4), color);
      // bordas da largura (offset horizontal ±width/2)
      for (const side of [-1, 1]) {
        const edge = piste.centerline.map((point, i) => {
          const next = piste.centerline[Math.min(i + 1, piste.centerline.length - 1)]!;
          const prev = piste.centerline[Math.max(i - 1, 0)]!;
          const dx = next.x - prev.x;
          const dz = next.z - prev.z;
          const len = Math.hypot(dx, dz) || 1;
          return {
            x: point.x + (-dz / len) * side * (piste.width / 2),
            y: point.y + 0.4,
            z: point.z + (dx / len) * side * (piste.width / 2),
          };
        });
        this.addLine(edge, color, 0.45);
      }
    }

    for (const region of definition.regions) {
      const geo = new THREE.RingGeometry(Math.max(0.5, region.radius - 0.5), region.radius, 40);
      const mat = new THREE.MeshBasicMaterial({
        color: REGION_COLOR[region.kind] ?? 0xffffff,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.geometries.push(geo);
      this.materials.push(mat);
      const ring = new THREE.Mesh(geo, mat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(region.position.x, region.position.y + 0.3, region.position.z);
      ring.renderOrder = 999;
      this.group.add(ring);
    }

    for (const lift of definition.lifts) {
      this.addLine(
        lift.path.map((p) => ({ ...p })),
        LIFT_COLOR,
      );
    }
  }

  private addLine(
    points: ReadonlyArray<{ x: number; y: number; z: number }>,
    color: number,
    opacity = 0.95,
  ): void {
    if (points.length < 2) return;
    const geo = new THREE.BufferGeometry().setFromPoints(
      points.map((p) => new THREE.Vector3(p.x, p.y, p.z)),
    );
    const mat = new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity });
    this.geometries.push(geo);
    this.materials.push(mat);
    const line = new THREE.Line(geo, mat);
    line.renderOrder = 999;
    this.group.add(line);
  }

  setEnabled(enabled: boolean): void {
    this.group.visible = enabled;
  }

  dispose(): void {
    for (const geo of this.geometries) geo.dispose();
    for (const mat of this.materials) mat.dispose();
    this.group.removeFromParent();
  }
}
