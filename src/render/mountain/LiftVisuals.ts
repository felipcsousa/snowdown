import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LiftDefinition } from '../../simulation/mountain/MountainDefinition';
import type { ChairPose } from '../../simulation/mountain/LiftSystem';

/**
 * Graybox chairlift visuals (P7 §17): cable polyline, towers at interior
 * path waypoints, station boxes and one InstancedMesh of chairs synced to
 * the simulation's chair poses. The PATH is the data; this is just a view.
 */
export class LiftVisuals {
  readonly group = new THREE.Group();

  private readonly chairs: THREE.InstancedMesh;
  private readonly chairCount: number;
  private readonly matrix = new THREE.Matrix4();
  private readonly quaternion = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly scale = new THREE.Vector3(1, 1, 1);
  private readonly scratchPos = new THREE.Vector3();
  private readonly disposables: Array<{ dispose(): void }> = [];

  constructor(
    lift: LiftDefinition,
    private readonly groundY: (x: number, z: number) => number,
  ) {
    this.group.name = `lift-${lift.id}`;

    // --- cabo (polilinha densificada) ---
    const cablePoints: THREE.Vector3[] = [];
    for (let i = 0; i < lift.path.length - 1; i++) {
      const a = lift.path[i]!;
      const b = lift.path[i + 1]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      const steps = Math.max(1, Math.round(len / 8));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        cablePoints.push(
          new THREE.Vector3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t),
        );
      }
    }
    const last = lift.path[lift.path.length - 1]!;
    cablePoints.push(new THREE.Vector3(last.x, last.y, last.z));
    const cableGeo = new THREE.BufferGeometry().setFromPoints(cablePoints);
    const cableMat = new THREE.LineBasicMaterial({ color: 0x3a3f46 });
    this.group.add(new THREE.Line(cableGeo, cableMat));
    this.disposables.push(cableGeo, cableMat);

    // --- torres nos waypoints internos ---
    const towerGeo = new THREE.CylinderGeometry(0.35, 0.55, 1, 8);
    const towerMat = new THREE.MeshStandardMaterial({ color: 0x8b929c, roughness: 0.8 });
    this.disposables.push(towerGeo, towerMat);
    for (let i = 1; i < lift.path.length - 1; i++) {
      const p = lift.path[i]!;
      const ground = this.groundY(p.x, p.z);
      const height = p.y - ground;
      if (height <= 0.5) continue;
      const tower = new THREE.Mesh(towerGeo, towerMat);
      tower.scale.set(1, height, 1);
      tower.position.set(p.x, ground + height / 2, p.z);
      tower.castShadow = true;
      this.group.add(tower);
    }

    // --- estações ---
    const stationGeo = new THREE.BoxGeometry(9, 4.5, 7);
    const stationMat = new THREE.MeshStandardMaterial({ color: 0x5b6570, roughness: 0.7 });
    this.disposables.push(stationGeo, stationMat);
    for (const station of [lift.bottomStation, lift.topStation]) {
      const mesh = new THREE.Mesh(stationGeo, stationMat);
      mesh.position.set(station.x, station.y + 2.25, station.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }

    // --- cadeiras (InstancedMesh) ---
    const pathLength = polylineLength(lift.path);
    const count = Math.max(1, Math.floor(pathLength / 90));
    this.chairCount = count;
    const hanger = new THREE.CylinderGeometry(0.06, 0.06, 2.2, 6);
    hanger.translate(0, 1.1, 0);
    const seat = new THREE.BoxGeometry(1.7, 0.16, 0.55);
    seat.translate(0, 0, 0.28);
    const back = new THREE.BoxGeometry(1.7, 0.7, 0.12);
    back.translate(0, 0.35, 0.55);
    const chairGeo = mergeGeometries([hanger, seat, back]);
    const chairMat = new THREE.MeshStandardMaterial({ color: 0xb23a3a, roughness: 0.6 });
    this.disposables.push(hanger, seat, back, chairGeo, chairMat);
    this.chairs = new THREE.InstancedMesh(chairGeo, chairMat, count);
    this.chairs.castShadow = true;
    this.chairs.frustumCulled = false;
    this.group.add(this.chairs);
  }

  /** Syncs instance matrices to the simulation's chair poses (same order). */
  updateChairs(poses: readonly ChairPose[]): void {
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

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
    this.chairs.dispose();
    this.group.removeFromParent();
  }
}

function polylineLength(points: readonly { x: number; y: number; z: number }[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(
      points[i]!.x - points[i - 1]!.x,
      points[i]!.y - points[i - 1]!.y,
      points[i]!.z - points[i - 1]!.z,
    );
  }
  return total;
}
