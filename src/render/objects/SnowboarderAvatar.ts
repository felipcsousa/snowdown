import * as THREE from 'three';
import type { Vec3 } from '../../simulation/state/Vec3';
import { cross } from '../../simulation/physics/snowboardMath';

/**
 * Graybox snowboarder: capsule body + thin box board. Primitives only — no
 * character, no animation. The root sits at the physics body center and the
 * whole group is oriented by the board frame (X=right, Y=up, Z=−forward).
 * Lean is a purely visual banking hint driven by steering intent.
 */
export class SnowboarderAvatar {
  readonly object: THREE.Group;

  private readonly leanGroup: THREE.Group;
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpBack = new THREE.Vector3();
  private readonly basis = new THREE.Matrix4();

  constructor() {
    const root = new THREE.Group();
    this.leanGroup = new THREE.Group();
    root.add(this.leanGroup);

    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.25, 0.9, 6, 12),
      new THREE.MeshStandardMaterial({ color: 0xff7a3c, roughness: 0.55, metalness: 0.05 }),
    );
    body.castShadow = true;
    this.leanGroup.add(body);

    const board = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.04, 1.5),
      new THREE.MeshStandardMaterial({ color: 0x27313d, roughness: 0.4, metalness: 0.2 }),
    );
    board.position.y = -0.72; // local −boardUp: encosta na superfície
    board.castShadow = true;
    this.leanGroup.add(board);

    // Nariz do board para leitura da direção.
    const nose = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.05, 0.12),
      new THREE.MeshStandardMaterial({ color: 0xe6b800, roughness: 0.5 }),
    );
    nose.position.set(0, -0.71, -0.75);
    this.leanGroup.add(nose);

    this.object = root;
  }

  setPose(position: Vec3, right: Vec3, up: Vec3, forward: Vec3, leanRad: number): void {
    this.tmpRight.set(right.x, right.y, right.z);
    this.tmpUp.set(up.x, up.y, up.z);
    const back = cross(right, up); // Z local = −forward
    this.tmpBack.set(back.x, back.y, back.z);
    this.basis.makeBasis(this.tmpRight, this.tmpUp, this.tmpBack);
    this.object.quaternion.setFromRotationMatrix(this.basis);
    this.object.position.set(position.x, position.y, position.z);
    this.leanGroup.rotation.z = leanRad;
  }

  dispose(): void {
    this.object.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    });
  }
}
