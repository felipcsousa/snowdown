import * as THREE from 'three';
import type { Vec3 } from '../../simulation/state/Vec3';
import { lerpAngle } from '../../simulation/state/interpolation';

/** Third-person follow camera oriented by the board's yaw. Render-only smoothing. */
export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;

  private static readonly behindDist = 8.5;
  private static readonly upDist = 4.2;
  private readonly lookAtOffset = new THREE.Vector3(0, 1.0, 0);
  private readonly current = new THREE.Vector3();
  private readonly desired = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3();
  private smoothedYaw = 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.1, 800);
    this.camera.position.set(0, 6, 11);
    this.current.copy(this.camera.position);
  }

  update(dtSec: number, target: Vec3, yaw = 0): void {
    // Suaviza o yaw (caminho curto) e orbita o offset atrás do board:
    // atrás = −forward = (−sin yaw, 0, +cos yaw).
    this.smoothedYaw = lerpAngle(this.smoothedYaw, yaw, 1 - Math.exp(-4 * dtSec));
    const behindX = -Math.sin(this.smoothedYaw) * ChaseCamera.behindDist;
    const behindZ = Math.cos(this.smoothedYaw) * ChaseCamera.behindDist;

    this.desired.set(target.x + behindX, target.y + ChaseCamera.upDist, target.z + behindZ);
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
