import * as THREE from 'three';
import type { Vec3 } from '../simulation/state/Vec3';
import type { Quat } from '../physics/PhysicsWorld';
import { SnowboarderAvatar } from './objects/SnowboarderAvatar';

/** Owns the THREE.Scene: sky, lights, graybox track meshes, avatar. No gameplay rules live here. */
export class SceneManager {
  readonly scene = new THREE.Scene();
  readonly avatar: SnowboarderAvatar;

  private readonly sun: THREE.DirectionalLight;
  private readonly sunOffset = new THREE.Vector3(25, 40, 15);
  private readonly trackMeshes: THREE.Mesh[] = [];

  constructor() {
    const skyColor = 0x9ec5e8;
    this.scene.background = new THREE.Color(skyColor);
    this.scene.fog = new THREE.Fog(skyColor, 100, 420);

    const hemi = new THREE.HemisphereLight(0xdfefff, 0x8fa3b5, 0.9);
    this.scene.add(hemi);

    this.sun = new THREE.DirectionalLight(0xffffff, 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 160;
    this.sun.shadow.camera.left = -45;
    this.sun.shadow.camera.right = 45;
    this.sun.shadow.camera.top = 45;
    this.sun.shadow.camera.bottom = -45;
    this.sun.shadow.bias = -0.0004;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.avatar = new SnowboarderAvatar();
    this.scene.add(this.avatar.object);
  }

  /** Adds one graybox track box (matching the physics collider 1:1). */
  addTrackSegment(center: Vec3, rotation: Quat, halfExtents: Vec3, alternate: boolean): void {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(halfExtents.x * 2, halfExtents.y * 2, halfExtents.z * 2),
      new THREE.MeshStandardMaterial({
        color: alternate ? 0xd6e1ec : 0xc2d1de,
        roughness: 1,
        metalness: 0,
      }),
    );
    mesh.position.set(center.x, center.y, center.z);
    mesh.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.trackMeshes.push(mesh);
  }

  /** Keeps the shadow frustum around the player. */
  updateSun(target: Vec3): void {
    this.sun.position.set(
      target.x + this.sunOffset.x,
      target.y + this.sunOffset.y,
      target.z + this.sunOffset.z,
    );
    this.sun.target.position.set(target.x, target.y, target.z);
    this.sun.target.updateMatrixWorld();
  }

  dispose(): void {
    this.avatar.dispose();
    for (const mesh of this.trackMeshes) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      this.scene.remove(mesh);
    }
    this.trackMeshes.length = 0;
  }
}
