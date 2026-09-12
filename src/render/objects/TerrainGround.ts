import * as THREE from 'three';

/** Visual ground plane + grid for motion reference. Visuals only, no collision. */
export class TerrainGround {
  readonly object: THREE.Group;

  constructor() {
    const group = new THREE.Group();

    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400),
      new THREE.MeshStandardMaterial({ color: 0xe4edf5, roughness: 1, metalness: 0 }),
    );
    plane.rotation.x = -Math.PI / 2;
    plane.receiveShadow = true;
    group.add(plane);

    const grid = new THREE.GridHelper(400, 80, 0xa9bfd4, 0xc4d5e4);
    grid.position.y = 0.01;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.5;
    group.add(grid);

    this.object = group;
  }

  dispose(): void {
    this.object.traverse((child) => {
      if (child instanceof THREE.Mesh || child instanceof THREE.GridHelper) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    });
  }
}
