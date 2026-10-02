import * as THREE from 'three';

export interface SceneryRegion {
  /** The region's merged meshes (one draw per material, all-or-nothing). */
  root: THREE.Object3D;
  bounds: THREE.Sphere;
  /** False for regions that never cast shadows (the far ranges). */
  castsShadows?: boolean;
}

export interface SceneryRegionStats {
  total: number;
  visible: number;
  shadowCasters: number;
}

/**
 * Regional scenery ownership: ONE place decides which region of a batched
 * scene draws and which may cast shadows. Adapters (the village sectors, the
 * far-range tiles) only produce regions — bounding sphere plus merged meshes
 * — and this module concentrates the spatial policy on top of them:
 *
 *   - a region outside the camera frustum (with a margin for shadows that
 *     reach into view) is hidden, so any visible strip submits its own
 *     buffers instead of the whole batch;
 *   - a shadow-casting region beyond the sun's shadow volume (~±340 m
 *     around the player) drops out of the shadow pass: its shadows could
 *     never reach the player anyway;
 *   - regions near the camera always stay visible (their shadows and
 *     contacts matter even offscreen).
 *
 * Beyond this, three.js' own per-mesh frustum cull applies; what the region
 * layer adds back is the all-or-nothing granularity the single merged batch
 * lost, and the shadow band it never had. Only meshes that were BORN
 * castShadow=true join the band — adapters mark their shadowable meshes at
 * build time and the window panes stay out.
 */
export class SceneryRegions {
  private readonly frustum = new THREE.Frustum();
  private readonly matrix = new THREE.Matrix4();
  private readonly cameraPosition = new THREE.Vector3();
  private readonly padded = new THREE.Sphere();
  /** Current cast state per region; flips only on change. */
  private readonly casting: boolean[];
  /** Whether the region may ever cast (False for the far ranges). */
  private readonly castable: boolean[];
  /** Meshes that were born castShadow=true, collected on the first update. */
  private shadowTargets: THREE.Object3D[][] | null = null;
  private snapshot: SceneryRegionStats;

  constructor(
    private readonly regions: readonly SceneryRegion[],
    private readonly shadowRangeM = 380,
    private readonly alwaysVisibleM = 70,
    private readonly frustumMarginM = 45,
  ) {
    this.castable = regions.map((r) => r.castsShadows !== false);
    this.casting = this.castable.slice();
    this.snapshot = { total: regions.length, visible: regions.length, shadowCasters: 0 };
  }

  update(camera: THREE.Camera): void {
    if (!this.shadowTargets) {
      this.shadowTargets = this.regions.map((region) => {
        const meshes: THREE.Object3D[] = [];
        region.root.traverse((child) => {
          if ((child as THREE.Mesh).isMesh && child.castShadow) meshes.push(child);
        });
        return meshes;
      });
    }
    const targets = this.shadowTargets;
    camera.updateWorldMatrix(true, false);
    camera.getWorldPosition(this.cameraPosition);
    this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.matrix);
    let visible = 0;
    let casters = 0;
    this.regions.forEach((region, i) => {
      const distance = Math.max(0, region.bounds.distanceToPoint(this.cameraPosition));
      this.padded.copy(region.bounds);
      this.padded.radius += this.frustumMarginM;
      const seen = distance < this.alwaysVisibleM || this.frustum.intersectsSphere(this.padded);
      region.root.visible = seen;
      const cast = this.castable[i]! && distance < this.shadowRangeM;
      if (cast !== this.casting[i]!) {
        for (const mesh of targets[i]!) mesh.castShadow = cast;
        this.casting[i] = cast;
      }
      if (seen) visible++;
      if (cast) casters++;
    });
    this.snapshot = { total: this.regions.length, visible, shadowCasters: casters };
  }

  stats(): SceneryRegionStats {
    return { ...this.snapshot };
  }
}
