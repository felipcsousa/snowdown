import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LiftDefinition } from '../../../simulation/mountain/MountainDefinition';
import type { ChairPose } from '../../../simulation/mountain/LiftSystem';
import { LiftPath, towerIndicesAlong } from '../../../simulation/mountain/LiftPath';
import { CHAIR_SEAT_OFFSET_Y } from '../../../simulation/mountain/pinepeak/pinepeakMountain';

/**
 * PinePeak chairlift visuals. The simulation path is the UP cable (the rider
 * sits on it); the return cable runs parallel 5.2 m to its left, towers
 * stand between both, and the return chairs mirror the up chairs so the
 * loop reads as one moving rope. Stations: concrete deck + grey bullwheel
 * housing with an orange band (trail-map reference).
 */

export const CABLE_GAP_M = 5.2;
/** Visual-only chairs between two simulated chairs (90 m → ~30 m gaps). */
const CHAIR_FILL = 2;
/** Beyond this distance chairs freeze (no per-frame upload). */
export const PINEPEAK_CHAIR_SYNC_DIST_M = 1400;

function chairGeometry(): { geometry: THREE.BufferGeometry; materials: THREE.Material[] } {
  const parts: THREE.BufferGeometry[] = [];
  const hanger = new THREE.CylinderGeometry(0.06, 0.06, 2.1, 6);
  hanger.translate(0, 1.2, 0.35);
  const grip = new THREE.BoxGeometry(0.45, 0.35, 0.3);
  grip.translate(0, 2.3, 0.35);
  const bar = new THREE.BoxGeometry(2.3, 0.08, 0.08);
  bar.translate(0, 0.62, -0.35);
  parts.push(hanger, grip, bar);
  const seat = new THREE.BoxGeometry(2.3, 0.16, 0.62);
  seat.translate(0, 0.08, 0.02);
  const back = new THREE.BoxGeometry(2.3, 0.72, 0.12);
  back.rotateX(-0.12);
  back.translate(0, 0.5, 0.36);
  const armL = new THREE.BoxGeometry(0.09, 0.4, 0.55);
  armL.translate(-1.15, 0.3, 0.05);
  const armR = armL.clone();
  armR.translate(2.3, 0, 0);
  const merged = mergeGeometries([...parts, seat, back, armL, armR], true)!;
  for (const g of [hanger, grip, bar, seat, back, armL, armR]) g.dispose();
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a2e35, roughness: 0.55, metalness: 0.4 });
  const red = new THREE.MeshStandardMaterial({ color: 0xd8382b, roughness: 0.5 });
  return { geometry: merged, materials: [dark, dark, dark, red, red, red, red] };
}

export class PinePeakLiftVisuals {
  readonly group = new THREE.Group();
  readonly centroid = new THREE.Vector3();
  /** Chair sync gate (Renderer stays map-agnostic; see LiftChairView). */
  readonly syncRadiusM = PINEPEAK_CHAIR_SYNC_DIST_M;
  private readonly path: LiftPath;
  private readonly upChairs: THREE.InstancedMesh;
  private readonly downChairs: THREE.InstancedMesh;
  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly quat = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly pos = new THREE.Vector3();
  private readonly scratch = { x: 0, y: 0, z: 0 };
  private readonly tangent = { x: 0, y: 0, z: 0 };

  constructor(
    private readonly lift: LiftDefinition,
    chairCount: number,
    groundY: (x: number, z: number) => number,
  ) {
    this.group.name = `lift-${lift.id}`;
    this.path = new LiftPath(lift.path);
    const pts = lift.path;
    for (const p of pts) this.centroid.add(new THREE.Vector3(p.x, p.y, p.z));
    this.centroid.divideScalar(pts.length);

    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    const dirX = last.x - first.x;
    const dirZ = last.z - first.z;
    const dirLen = Math.hypot(dirX, dirZ) || 1;
    // Left of travel (looking uphill) = return side.
    const leftX = -dirZ / dirLen;
    const leftZ = dirX / dirLen;
    const yaw = Math.atan2(dirX, dirZ);

    const steel = new THREE.MeshStandardMaterial({
      color: 0x4a5058,
      roughness: 0.5,
      metalness: 0.45,
    });
    const orange = new THREE.MeshStandardMaterial({ color: 0xf06a1f, roughness: 0.6 });
    const concrete = new THREE.MeshStandardMaterial({ color: 0xa7abb2, roughness: 0.9 });
    const housing = new THREE.MeshStandardMaterial({
      color: 0x8b9199,
      roughness: 0.45,
      metalness: 0.35,
    });
    const cableMat = new THREE.LineBasicMaterial({ color: 0x1b1d21 });
    this.disposables.push(steel, orange, concrete, housing, cableMat);

    // --- cables (up + return), with sag between towers ---
    const towerIdx = towerIndicesAlong(pts.length);
    const knots = [0, ...towerIdx, pts.length - 1];
    for (const side of [0, 1]) {
      const cable: THREE.Vector3[] = [];
      for (let j = 0; j < knots.length - 1; j++) {
        const a = pts[knots[j]!]!;
        const b = pts[knots[j + 1]!]!;
        const span = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        const steps = Math.max(2, Math.round(span / 8));
        const sag = Math.min(3.5, span * 0.018);
        for (let s = 0; s < steps; s++) {
          const t = s / steps;
          cable.push(
            new THREE.Vector3(
              a.x + (b.x - a.x) * t + leftX * CABLE_GAP_M * side,
              a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t),
              a.z + (b.z - a.z) * t + leftZ * CABLE_GAP_M * side,
            ),
          );
        }
      }
      cable.push(
        new THREE.Vector3(
          last.x + leftX * CABLE_GAP_M * side,
          last.y,
          last.z + leftZ * CABLE_GAP_M * side,
        ),
      );
      const geo = new THREE.BufferGeometry().setFromPoints(cable);
      this.group.add(new THREE.Line(geo, cableMat));
      this.disposables.push(geo);
    }

    // --- towers between the cables ---
    const slots: Record<
      'steel' | 'orange' | 'concrete' | 'housing' | 'snow',
      THREE.BufferGeometry[]
    > = {
      steel: [],
      orange: [],
      concrete: [],
      housing: [],
      snow: [],
    };
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));
    const put = (
      slot: keyof typeof slots,
      g: THREE.BufferGeometry,
      x: number,
      y: number,
      z: number,
    ): void => {
      m.compose(new THREE.Vector3(x, y, z), q, this.one);
      slots[slot].push(g.clone().applyMatrix4(m));
    };
    const cx = leftX * CABLE_GAP_M * 0.5;
    const cz = leftZ * CABLE_GAP_M * 0.5;
    for (const idx of towerIdx) {
      const p = pts[idx]!;
      const tx = p.x + cx;
      const tz = p.z + cz;
      const ground = groundY(tx, tz);
      const top = p.y + 0.5;
      const height = top - ground;
      if (height < 1) continue;
      const column = new THREE.CylinderGeometry(0.34, 0.5, height, 8);
      put('steel', column, tx, ground + height / 2, tz);
      column.dispose();
      const base = new THREE.CylinderGeometry(0.62, 0.62, 2.2, 8);
      put('orange', base, tx, ground + 1.1, tz);
      base.dispose();
      const foot = new THREE.BoxGeometry(1.8, 0.6, 1.8);
      put('concrete', foot, tx, ground + 0.2, tz);
      foot.dispose();
      // Crossarm spanning both cables + sheave trains.
      const arm = new THREE.BoxGeometry(CABLE_GAP_M + 1.6, 0.34, 0.34);
      put('steel', arm, tx, top + 0.2, tz);
      arm.dispose();
      for (const side of [-0.5, 0.5]) {
        const train = new THREE.BoxGeometry(0.22, 0.3, 2.6);
        const sx = tx + leftX * CABLE_GAP_M * side;
        const sz = tz + leftZ * CABLE_GAP_M * side;
        put('steel', train, sx, top - 0.05, sz);
        train.dispose();
      }
    }

    // --- stations ---
    for (const [station, isTop] of [
      [first, false],
      [last, true],
    ] as const) {
      const sx = station.x + cx;
      const sz = station.z + cz;
      const ground = groundY(sx, sz);
      const deck = new THREE.BoxGeometry(11, 0.3, 14);
      put('concrete', deck, sx, ground + 0.05, sz);
      deck.dispose();
      // Bullwheel housing sits BEHIND the loading point (beyond the top
      // exit): the rider — and the chase camera — stay in open air.
      const along = isTop ? 12 : -12;
      const hx = sx + Math.sin(yaw) * along;
      const hz = sz + Math.cos(yaw) * along;
      const hGround = groundY(hx, hz);
      const hy = Math.max(station.y, hGround + 3) + 1.6;
      const legs = new THREE.BoxGeometry(0.9, hy - hGround, 0.9);
      for (const lz of [-3, 3]) {
        for (const lx of [-2.8, 2.8]) {
          const lxw = hx + Math.cos(yaw) * lx + Math.sin(yaw) * lz;
          const lzw = hz - Math.sin(yaw) * lx + Math.cos(yaw) * lz;
          put('steel', legs, lxw, hGround + (hy - hGround) / 2, lzw);
        }
      }
      legs.dispose();
      const bodyGeo = new THREE.BoxGeometry(CABLE_GAP_M + 4, 2.4, 9);
      const band = new THREE.BoxGeometry(CABLE_GAP_M + 4.1, 0.5, 9.1);
      const cap = new THREE.BoxGeometry(CABLE_GAP_M + 4.6, 0.5, 9.6);
      put('housing', bodyGeo, hx, hy + 1.2, hz);
      put('orange', band, hx, hy + 0.3, hz);
      put('snow', cap, hx, hy + 2.6, hz);
      bodyGeo.dispose();
      band.dispose();
      cap.dispose();
      // Rope loop from the loading point into the bullwheel.
      for (const side of [0, 1]) {
        const ox = leftX * CABLE_GAP_M * side;
        const oz = leftZ * CABLE_GAP_M * side;
        const geo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(station.x + ox, station.y, station.z + oz),
          new THREE.Vector3(hx - cx + ox, hy + 0.6, hz - cz + oz),
        ]);
        this.group.add(new THREE.Line(geo, cableMat));
        this.disposables.push(geo);
      }
      // Operator hut.
      const hut = new THREE.BoxGeometry(3.2, 2.8, 3.2);
      const hutX = sx + Math.cos(yaw) * 7.5;
      const hutZ = sz - Math.sin(yaw) * 7.5;
      put('concrete', hut, hutX, groundY(hutX, hutZ) + 1.4, hutZ);
      hut.dispose();
      const hutRoof = new THREE.BoxGeometry(3.8, 0.35, 3.8);
      put('orange', hutRoof, hutX, groundY(hutX, hutZ) + 2.95, hutZ);
      hutRoof.dispose();
    }

    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf2f6fb, roughness: 0.85 });
    this.disposables.push(snowMat);
    const matFor = { steel, orange, concrete, housing, snow: snowMat } as const;
    for (const slot of ['steel', 'orange', 'concrete', 'housing', 'snow'] as const) {
      const merged = mergeGeometries(slots[slot]);
      for (const g of slots[slot]) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, matFor[slot]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.disposables.push(merged);
    }

    const chair = chairGeometry();
    this.disposables.push(chair.geometry, ...chair.materials);
    const chairSlots = chairCount * (CHAIR_FILL + 1);
    this.upChairs = new THREE.InstancedMesh(chair.geometry, chair.materials, chairSlots);
    this.downChairs = new THREE.InstancedMesh(chair.geometry, chair.materials, chairSlots);
    for (const mesh of [this.upChairs, this.downChairs]) {
      mesh.count = 0;
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }
    this.leftX = leftX;
    this.leftZ = leftZ;
  }

  private leftX = 0;
  private leftZ = 0;

  /**
   * Syncs both chair lines to the simulation poses. The simulation's chairs
   * (the ones a rider can board) are authoritative; CHAIR_FILL visual-only
   * chairs ride between each pair so the rope reads as busy as a real lift.
   */
  update(poses: readonly ChairPose[]): void {
    const n = poses.length;
    if (n === 0) return;
    const L = this.path.totalLength;
    const step = L / n / (CHAIR_FILL + 1);
    let k = 0;
    for (let i = 0; i < n; i++) {
      const pose = poses[i]!;
      const sUp = this.arcOf(pose);
      for (let j = 0; j <= CHAIR_FILL; j++) {
        if (j === 0) {
          // Chair faces −Z locally; θ = −yaw aligns it with the travel heading.
          this.euler.set(0, -pose.yaw, 0);
          this.pos.set(pose.position.x, pose.position.y + CHAIR_SEAT_OFFSET_Y, pose.position.z);
        } else {
          this.placeOnLine((sUp + step * j) % L, 0, false);
        }
        this.quat.setFromEuler(this.euler);
        this.matrix.compose(this.pos, this.quat, this.one);
        this.upChairs.setMatrixAt(k, this.matrix);
        // Return line: arc mirrored along the loop, offset half a gap.
        this.placeOnLine((L - sUp - step * j + step * 0.5 + L) % L, CABLE_GAP_M, true);
        this.quat.setFromEuler(this.euler);
        this.matrix.compose(this.pos, this.quat, this.one);
        this.downChairs.setMatrixAt(k, this.matrix);
        k++;
      }
    }
    this.upChairs.count = k;
    this.downChairs.count = k;
    this.upChairs.instanceMatrix.needsUpdate = true;
    this.downChairs.instanceMatrix.needsUpdate = true;
  }

  /** Writes pos/euler for a chair at arc `s` on the up (0) or return line. */
  private placeOnLine(s: number, lateral: number, returning: boolean): void {
    this.path.positionAt(s, this.scratch);
    this.path.tangentAt(s, this.tangent);
    const heading = Math.atan2(this.tangent.x, -this.tangent.z) + (returning ? Math.PI : 0);
    this.euler.set(0, -heading, 0);
    this.pos.set(
      this.scratch.x + this.leftX * lateral,
      this.scratch.y - this.lift.seatDropM + CHAIR_SEAT_OFFSET_Y,
      this.scratch.z + this.leftZ * lateral,
    );
  }

  /** Arc length of a chair from its XZ position (straight lifts). */
  private arcOf(pose: ChairPose): number {
    const a = this.lift.path[0]!;
    const b = this.lift.path[this.lift.path.length - 1]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const t = ((pose.position.x - a.x) * dx + (pose.position.z - a.z) * dz) / (dx * dx + dz * dz);
    return Math.min(1, Math.max(0, t)) * this.path.totalLength;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.upChairs.dispose();
    this.downChairs.dispose();
    this.group.removeFromParent();
  }
}
