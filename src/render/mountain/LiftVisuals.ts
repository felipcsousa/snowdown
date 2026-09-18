import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LiftDefinition } from '../../simulation/mountain/MountainDefinition';
import type { ChairPose } from '../../simulation/mountain/LiftSystem';
import { towerIndicesAlong } from '../../simulation/mountain/LiftPath';

/**
 * Chairlift visuals (P7 §17, dream-loop fidelity pass): cable polyline,
 * dark-steel pylons with orange base pads at TOWER waypoints (~110 m spacing
 * along the resampled path, P12.2), station boxes and one InstancedMesh of
 * chairs synced to the simulation's chair poses. The PATH is the data; this
 * is just a view.
 *
 * Perf: all towers of a lift are merged into ~5 meshes keyed by material
 * (vs 9 meshes per tower before) — shadow casting survives only on the merged
 * columns and feet; sheaves/crossbars/pads are too thin to matter.
 */

/** Beyond this distance from the player a lift's chairs freeze at their last
 *  synced poses (the per-frame matrix upload is skipped). Empty cables read
 *  as broken lifts, so far lifts keep rendering — 1100 m covers riding beside
 *  a lift whose centroid is already well down-slope. */
export const CHAIR_UPDATE_MAX_DIST_M = 1100;

/** Material-keyed merge slots for the tower parts. */
type TowerSlot = 'feet' | 'pads' | 'columns' | 'tops' | 'sheaves';
export class LiftVisuals {
  readonly group = new THREE.Group();

  /**
   * Static proxy for where the chairs concentrate (path average). The
   * Renderer distance-gates the per-frame chair sync against it; computed
   * once from the lift path.
   */
  readonly chairCentroid = new THREE.Vector3();

  private readonly chairs: THREE.InstancedMesh;
  private readonly chairCount: number;
  private chairsHidden = false;
  private readonly matrix = new THREE.Matrix4();
  private readonly quaternion = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly scale = new THREE.Vector3(1, 1, 1);
  private readonly scratchPos = new THREE.Vector3();
  private readonly disposables: Array<{ dispose(): void }> = [];

  constructor(
    lift: LiftDefinition,
    chairCount: number,
    private readonly groundY: (x: number, z: number) => number,
  ) {
    this.group.name = `lift-${lift.id}`;

    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const p of lift.path) {
      cx += p.x;
      cy += p.y;
      cz += p.z;
    }
    this.chairCentroid.set(cx / lift.path.length, cy / lift.path.length, cz / lift.path.length);

    // --- cabo (polilinha densificada, com catenária entre TORRES) ---
    // The exported path is dense (14 m); the catenary sag spans tower gaps
    // (~110 m), with the cable anchored at every tower top.
    const towerIdx = towerIndicesAlong(lift.path.length);
    const cablePoints: THREE.Vector3[] = [];
    const addCableSpan = (from: number, to: number): void => {
      const a = lift.path[from]!;
      const b = lift.path[to]!;
      const span = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      const steps = Math.max(1, Math.round(span / 8));
      // real haul ropes sag between towers; cap so short hops stay taut
      const sag = Math.min(5.0, span * 0.02);
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const bow = 4.0 * t * (1.0 - t); // parabola, 0 at towers
        cablePoints.push(
          new THREE.Vector3(
            a.x + (b.x - a.x) * t,
            a.y + (b.y - a.y) * t - sag * bow,
            a.z + (b.z - a.z) * t,
          ),
        );
      }
    };
    for (let k = 0; k < towerIdx.length; k++) {
      addCableSpan(k === 0 ? 0 : towerIdx[k - 1]!, towerIdx[k]!);
    }
    addCableSpan(towerIdx[towerIdx.length - 1] ?? 0, lift.path.length - 1);
    const last = lift.path[lift.path.length - 1]!;
    cablePoints.push(new THREE.Vector3(last.x, last.y, last.z));
    const cableGeo = new THREE.BufferGeometry().setFromPoints(cablePoints);
    const cableMat = new THREE.LineBasicMaterial({ color: 0x1f2226 });
    this.group.add(new THREE.Line(cableGeo, cableMat));
    this.disposables.push(cableGeo, cableMat);

    // --- torres nos waypoints internos: coluna + travessa + polias ---
    // Medium-grey galvanized steel (the target reads light against snow, not
    // near-black) with a vivid orange pad at the base. All towers are baked
    // into ONE merged geometry per material slot (5 draws per lift, was
    // 9 meshes per tower); shadow casting stays on columns/feet only.
    const columnGeo = new THREE.CylinderGeometry(0.36, 0.58, 1, 10);
    const columnTopGeo = new THREE.CylinderGeometry(0.24, 0.36, 1, 8);
    const crossbarGeo = new THREE.BoxGeometry(4.4, 0.35, 0.35);
    const sheaveGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.16, 12);
    sheaveGeo.rotateZ(Math.PI / 2);
    const footGeo = new THREE.CylinderGeometry(0.72, 0.9, 0.7, 10);
    const padGeo = new THREE.CylinderGeometry(0.58, 0.66, 1.4, 10);
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x484f57,
      roughness: 0.5,
      metalness: 0.35,
    });
    const steelLightMat = new THREE.MeshStandardMaterial({
      color: 0x5b636c,
      roughness: 0.55,
      metalness: 0.3,
    });
    const padMat = new THREE.MeshStandardMaterial({ color: 0xe07f2e, roughness: 0.7 });
    const concreteMat = new THREE.MeshStandardMaterial({ color: 0x9a9ea6, roughness: 0.9 });
    this.disposables.push(
      columnGeo,
      columnTopGeo,
      crossbarGeo,
      sheaveGeo,
      footGeo,
      padGeo,
      steelMat,
      steelLightMat,
      padMat,
      concreteMat,
    );
    const towerParts: Record<TowerSlot, THREE.BufferGeometry[]> = {
      feet: [],
      pads: [],
      columns: [],
      tops: [],
      sheaves: [],
    };
    const partMatrix = new THREE.Matrix4();
    const partPos = new THREE.Vector3();
    const partQuat = new THREE.Quaternion();
    const partScale = new THREE.Vector3();
    const identityQuat = new THREE.Quaternion();
    const bake = (
      slot: TowerSlot,
      geo: THREE.BufferGeometry,
      x: number,
      y: number,
      z: number,
      quat: THREE.Quaternion,
      sy: number,
    ): void => {
      partPos.set(x, y, z);
      partQuat.copy(quat);
      partScale.set(1, sy, 1);
      partMatrix.compose(partPos, partQuat, partScale);
      towerParts[slot].push(geo.clone().applyMatrix4(partMatrix));
    };
    for (const idx of towerIdx) {
      const p = lift.path[idx]!;
      const ground = this.groundY(p.x, p.z);
      const height = p.y - ground;
      if (height <= 0.5) continue;
      const prev = lift.path[Math.max(0, idx - 2)]!;
      const next = lift.path[Math.min(lift.path.length - 1, idx + 2)]!;
      const yaw = Math.atan2(next.x - prev.x, next.z - prev.z);
      const barYaw = yaw + Math.PI / 2;
      // foot + orange protective pad around the column base (operational areas)
      bake('feet', footGeo, p.x, ground + 0.35, p.z, identityQuat, 1);
      bake('pads', padGeo, p.x, ground + 1.3, p.z, identityQuat, 1);
      bake(
        'columns',
        columnGeo,
        p.x,
        ground + height * 0.36 + 0.55,
        p.z,
        identityQuat,
        height * 0.72,
      );
      bake('tops', columnTopGeo, p.x, ground + height * 0.89, p.z, identityQuat, height * 0.34);
      // crossbar perpendicular to the cable, just below the top
      const barQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, barYaw, 0));
      bake('tops', crossbarGeo, p.x, ground + height + 0.12, p.z, barQuat, 1);
      const barDirX = Math.sin(barYaw);
      const barDirZ = Math.cos(barYaw);
      const sheaveQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));
      for (const side of [-1.55, -0.55, 0.55, 1.55]) {
        bake(
          'sheaves',
          sheaveGeo,
          p.x + barDirX * side,
          ground + height + 0.6,
          p.z + barDirZ * side,
          sheaveQuat,
          1,
        );
      }
    }
    const addMergedTowers = (
      slot: TowerSlot,
      material: THREE.Material,
      castShadow: boolean,
    ): void => {
      const parts = towerParts[slot];
      const merged = mergeGeometries(parts);
      for (const geo of parts) geo.dispose();
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = castShadow;
      this.group.add(mesh);
      this.disposables.push(merged);
    };
    addMergedTowers('feet', concreteMat, true);
    addMergedTowers('pads', padMat, false);
    addMergedTowers('columns', steelMat, true);
    addMergedTowers('tops', steelLightMat, false);
    addMergedTowers('sheaves', steelMat, false);

    // --- estações: corpo em madeira + telhado nevado + boca do bullwheel ---
    const bodyGeo = new THREE.BoxGeometry(10, 4, 7);
    const roofGeo = new THREE.BoxGeometry(11, 0.6, 8);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x6e5138, roughness: 0.85 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xeef3f8, roughness: 0.85 });
    this.disposables.push(bodyGeo, roofGeo, bodyMat, roofMat);
    for (const station of [lift.bottomStation, lift.topStation]) {
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      body.position.set(station.x, station.y + 2, station.z);
      body.castShadow = true;
      body.receiveShadow = true;
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.position.set(station.x, station.y + 4.3, station.z);
      roof.castShadow = true;
      this.group.add(body, roof);
    }

    // --- cadeiras (InstancedMesh) — contagem VEM da simulação (fonte única) ---
    // Target low-poly look: vivid RED seats/back/armrests on a dark frame.
    const count = chairCount;
    this.chairCount = count;
    const hanger = new THREE.CylinderGeometry(0.07, 0.07, 2.2, 6);
    hanger.translate(0, 1.1, 0);
    const grip = new THREE.BoxGeometry(0.5, 0.3, 0.3);
    grip.translate(0, 2.1, 0);
    const seat = new THREE.BoxGeometry(1.8, 0.18, 0.6);
    seat.translate(0, 0.1, 0.28);
    const back = new THREE.BoxGeometry(1.8, 0.8, 0.14);
    back.translate(0, 0.55, 0.56);
    const armrestGeoL = new THREE.BoxGeometry(0.1, 0.5, 0.5);
    armrestGeoL.translate(-0.85, 0.42, 0.3);
    const armrestGeoR = new THREE.BoxGeometry(0.1, 0.5, 0.5);
    armrestGeoR.translate(0.85, 0.42, 0.3);
    // useGroups → one material slot per source geometry: [hanger, grip] dark
    // frame, [seat, back, armrests] painted red like the reference chairs.
    const chairGeo = mergeGeometries([hanger, grip, seat, back, armrestGeoL, armrestGeoR], true);
    const chairFrameMat = new THREE.MeshStandardMaterial({ color: 0x2c3038, roughness: 0.6 });
    const chairRedMat = new THREE.MeshStandardMaterial({ color: 0xd0342a, roughness: 0.55 });
    const chairMats = [
      chairFrameMat,
      chairFrameMat,
      chairRedMat,
      chairRedMat,
      chairRedMat,
      chairRedMat,
    ];
    this.disposables.push(
      hanger,
      grip,
      seat,
      back,
      armrestGeoL,
      armrestGeoR,
      chairGeo,
      chairFrameMat,
      chairRedMat,
    );
    this.chairs = new THREE.InstancedMesh(chairGeo, chairMats, count);
    this.chairs.count = 0; // no synced poses yet — never draw identity matrices
    this.chairs.castShadow = true;
    this.chairs.frustumCulled = false;
    this.group.add(this.chairs);
  }

  /** Syncs instance matrices to the simulation's chair poses (same order). */
  updateChairs(poses: readonly ChairPose[]): void {
    this.chairsHidden = false;
    const n = Math.min(poses.length, this.chairCount);
    for (let i = 0; i < n; i++) {
      const pose = poses[i]!;
      this.euler.set(0, pose.yaw, 0);
      this.quaternion.setFromEuler(this.euler);
      this.scratchPos.set(pose.position.x, pose.position.y + 2.2, pose.position.z);
      this.matrix.compose(this.scratchPos, this.quaternion, this.scale);
      this.chairs.setMatrixAt(i, this.matrix);
    }
    this.chairs.count = n;
    this.chairs.instanceMatrix.needsUpdate = true;
  }

  /** Distance gate (CHAIR_UPDATE_MAX_DIST_M): skip the matrix upload and
   *  freeze the chairs at their last synced poses — idempotent so far lifts
   *  cost one branch per frame. Never zeroes the count: empty cables read as
   *  broken lifts. */
  hideChairs(): void {
    this.chairsHidden = true;
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
    this.chairs.dispose();
    this.group.removeFromParent();
  }
}
