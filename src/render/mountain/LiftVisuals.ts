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
    chairCount: number,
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

    // --- torres nos waypoints internos: coluna + travessa + polias ---
    const columnGeo = new THREE.CylinderGeometry(0.22, 0.4, 1, 8);
    const crossbarGeo = new THREE.BoxGeometry(3.6, 0.28, 0.28);
    const sheaveGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.14, 10);
    sheaveGeo.rotateZ(Math.PI / 2);
    const footGeo = new THREE.CylinderGeometry(0.55, 0.7, 0.5, 8);
    const bandGeo = new THREE.CylinderGeometry(0.3, 0.34, 1.4, 8);
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x535d68, roughness: 0.65 });
    const bandMat = new THREE.MeshStandardMaterial({ color: 0xd9772f, roughness: 0.7 });
    this.disposables.push(columnGeo, crossbarGeo, sheaveGeo, footGeo, bandGeo, steelMat, bandMat);
    for (let i = 1; i < lift.path.length - 1; i++) {
      const p = lift.path[i]!;
      const ground = this.groundY(p.x, p.z);
      const height = p.y - ground;
      if (height <= 0.5) continue;
      const prev = lift.path[i - 1]!;
      const next = lift.path[i + 1]!;
      const yaw = Math.atan2(next.x - prev.x, next.z - prev.z);
      const tower = new THREE.Group();
      tower.position.set(p.x, ground, p.z);

      const column = new THREE.Mesh(columnGeo, steelMat);
      column.scale.set(1, height, 1);
      column.position.y = height / 2 + 0.2;
      column.castShadow = true;
      tower.add(column);

      const foot = new THREE.Mesh(footGeo, steelMat);
      foot.position.y = 0.25;
      tower.add(foot);

      const band = new THREE.Mesh(bandGeo, bandMat);
      band.position.y = height * 0.5;
      tower.add(band);

      // crossbar + sheaves perpendicular to the cable, just below the top
      const bar = new THREE.Mesh(crossbarGeo, steelMat);
      bar.position.y = height + 0.1;
      bar.rotation.y = yaw + Math.PI / 2;
      bar.castShadow = true;
      tower.add(bar);
      for (const side of [-1.1, 1.1]) {
        const wheel = new THREE.Mesh(sheaveGeo, steelMat);
        wheel.position.set(Math.sin(yaw + Math.PI / 2) * side, height + 0.55, Math.cos(yaw + Math.PI / 2) * side);
        wheel.rotation.y = yaw;
        tower.add(wheel);
      }
      this.group.add(tower);
    }

    // --- estações: corpo em madeira + telhado + boca do bullwheel ---
    const bodyGeo = new THREE.BoxGeometry(10, 4, 7);
    const roofGeo = new THREE.BoxGeometry(11, 0.5, 8);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x9c7f5f, roughness: 0.8 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x4a525c, roughness: 0.7 });
    this.disposables.push(bodyGeo, roofGeo, bodyMat, roofMat);
    for (const station of [lift.bottomStation, lift.topStation]) {
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      body.position.set(station.x, station.y + 2, station.z);
      body.castShadow = true;
      body.receiveShadow = true;
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.position.set(station.x, station.y + 4.25, station.z);
      roof.castShadow = true;
      this.group.add(body, roof);
    }

    // --- cadeiras (InstancedMesh) — contagem VEM da simulação (fonte única) ---
    const count = chairCount;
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
