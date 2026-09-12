import * as THREE from 'three';
import type { Vec3 } from '../../simulation/state/Vec3';

/** Visual stand-in for the player. Renders interpolated sim state; owns no gameplay data. */
export class PlayerAvatar {
  readonly object: THREE.Group;

  constructor() {
    const group = new THREE.Group();

    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.3, 1.0, 8, 16),
      new THREE.MeshStandardMaterial({ color: 0xff7a3c, roughness: 0.55, metalness: 0.05 }),
    );
    body.castShadow = true;
    group.add(body);

    // Nose marker so the facing direction is readable.
    const nose = new THREE.Mesh(
      new THREE.ConeGeometry(0.09, 0.3, 12),
      new THREE.MeshStandardMaterial({ color: 0x2c3e50, roughness: 0.7 }),
    );
    nose.rotation.x = -Math.PI / 2;
    nose.position.set(0, 0.1, -0.72);
    nose.castShadow = true;
    group.add(nose);

    this.object = group;
  }

  setPosition(position: Vec3): void {
    this.object.position.set(position.x, position.y, position.z);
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
