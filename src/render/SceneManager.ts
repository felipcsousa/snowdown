import * as THREE from 'three';
import type { Vec3 } from '../simulation/state/Vec3';
import { TerrainGround } from './objects/TerrainGround';
import { PlayerAvatar } from './objects/PlayerAvatar';

/** Owns the THREE.Scene: sky, lights, world objects. No gameplay rules live here. */
export class SceneManager {
  readonly scene = new THREE.Scene();
  readonly avatar: PlayerAvatar;

  private readonly sun: THREE.DirectionalLight;
  private readonly sunOffset = new THREE.Vector3(25, 40, 15);
  private readonly ground: TerrainGround;

  constructor() {
    const skyColor = 0x9ec5e8;
    this.scene.background = new THREE.Color(skyColor);
    this.scene.fog = new THREE.Fog(skyColor, 80, 320);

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

    this.ground = new TerrainGround();
    this.scene.add(this.ground.object);

    this.avatar = new PlayerAvatar();
    this.scene.add(this.avatar.object);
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
    this.ground.dispose();
    this.avatar.dispose();
  }
}
