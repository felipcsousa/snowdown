import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LiftDefinition } from '../../simulation/mountain/MountainDefinition';
import type { ChairPose } from '../../simulation/mountain/LiftSystem';

/**
 * Chairlift visuals (P7 §17, dream-loop fidelity pass): cable polyline,
 * dark-steel pylons with orange base pads at interior path waypoints, station
 * boxes and one InstancedMesh of chairs synced to the simulation's chair
 * poses. The PATH is the data; this is just a view.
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

    // --- cabo (polilinha densificada, com catenária entre torres) ---
    const cablePoints: THREE.Vector3[] = [];
    for (let i = 0; i < lift.path.length - 1; i++) {
      const a = lift.path[i]!;
      const b = lift.path[i + 1]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      const steps = Math.max(1, Math.round(len / 8));
      // real haul ropes sag between towers; cap so short hops stay taut
      const sag = Math.min(5.0, len * 0.02);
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
    }
    const last = lift.path[lift.path.length - 1]!;
    cablePoints.push(new THREE.Vector3(last.x, last.y, last.z));
    const cableGeo = new THREE.BufferGeometry().setFromPoints(cablePoints);
    const cableMat = new THREE.LineBasicMaterial({ color: 0x1f2226 });
    this.group.add(new THREE.Line(cableGeo, cableMat));
    this.disposables.push(cableGeo, cableMat);

    // --- torres nos waypoints internos: coluna + travessa + polias ---
    // Medium-grey galvanized steel (the target reads light against snow, not
    // near-black) with a vivid orange pad at the base.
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

      const foot = new THREE.Mesh(footGeo, concreteMat);
      foot.position.y = 0.35;
      tower.add(foot);

      // orange protective pad around the column base (operational areas)
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.position.y = 1.3;
      pad.castShadow = true;
      tower.add(pad);

      const column = new THREE.Mesh(columnGeo, steelMat);
      column.scale.set(1, height * 0.72, 1);
      column.position.y = height * 0.36 + 0.55;
      column.castShadow = true;
      tower.add(column);

      const columnTop = new THREE.Mesh(columnTopGeo, steelLightMat);
      columnTop.scale.set(1, height * 0.34, 1);
      columnTop.position.y = height * 0.89;
      columnTop.castShadow = true;
      tower.add(columnTop);

      // crossbar + sheave pairs perpendicular to the cable, just below the top
      const bar = new THREE.Mesh(crossbarGeo, steelLightMat);
      bar.position.y = height + 0.12;
      bar.rotation.y = yaw + Math.PI / 2;
      bar.castShadow = true;
      tower.add(bar);
      const barDirX = Math.sin(yaw + Math.PI / 2);
      const barDirZ = Math.cos(yaw + Math.PI / 2);
      for (const side of [-1.55, -0.55, 0.55, 1.55]) {
        const wheel = new THREE.Mesh(sheaveGeo, steelMat);
        wheel.position.set(barDirX * side, height + 0.6, barDirZ * side);
        wheel.rotation.y = yaw;
        tower.add(wheel);
      }
      this.group.add(tower);
    }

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
