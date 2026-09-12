import * as THREE from 'three';
import type { Vec3 } from '../../simulation/state/Vec3';

/** Third-person follow camera. Render-only: purely visual smoothing. */
export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;

  private readonly offset = new THREE.Vector3(0, 4.2, 8.5);
  private readonly lookAtOffset = new THREE.Vector3(0, 1.0, 0);
  private readonly current = new THREE.Vector3();
  private readonly desired = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.1, 800);
    this.camera.position.set(0, 6, 11);
    this.current.copy(this.camera.position);
  }

  update(dtSec: number, target: Vec3): void {
    this.desired.set(target.x + this.offset.x, target.y + this.offset.y, target.z + this.offset.z);
    // Exponential smoothing is frame-rate independent.
    const blend = 1 - Math.exp(-5 * dtSec);
    this.current.lerp(this.desired, blend);
    this.camera.position.copy(this.current);

    this.lookTarget.set(
      target.x + this.lookAtOffset.x,
      target.y + this.lookAtOffset.y,
      target.z + this.lookAtOffset.z,
    );
    this.camera.lookAt(this.lookTarget);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
