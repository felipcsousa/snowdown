import * as THREE from 'three';

export interface ResidentVisual {
  root: THREE.Object3D;
  dispose(): void;
}
export interface SceneryChunk {
  bounds: THREE.Sphere;
  create(): ResidentVisual | null;
}
interface ResidentEntry {
  chunk: SceneryChunk;
  visual: ResidentVisual | null;
  lastNeeded: number;
}
export interface ResidencyStats {
  total: number;
  resident: number;
  visible: number;
  queued: number;
  created: number;
  evicted: number;
}

/** Nearby GPU buffers are a timed cache. Shared templates remain owned by the library. */
export class SceneryResidency {
  private readonly entries: ResidentEntry[];
  private readonly frustum = new THREE.Frustum();
  private readonly matrix = new THREE.Matrix4();
  private readonly preloadBounds = new THREE.Sphere();
  private readonly cameraPosition = new THREE.Vector3();
  private created = 0;
  private evicted = 0;
  private snapshot: ResidencyStats;
  constructor(
    private readonly root: THREE.Object3D,
    chunks: readonly SceneryChunk[],
    private readonly range = 350,
    private readonly graceSec = 5,
    private readonly buildsPerUpdate = 2,
    private readonly frustumMargin = 0,
    /** Chunks this close are hidden while off screen but never evicted: the
     *  camera can swing back onto them within a frame. */
    private readonly keepWithin = 0,
  ) {
    this.entries = chunks.map((chunk) => ({ chunk, visual: null, lastNeeded: -Infinity }));
    this.snapshot = {
      total: chunks.length,
      resident: 0,
      visible: 0,
      queued: 0,
      created: 0,
      evicted: 0,
    };
  }
  update(camera: THREE.Camera, now: number): void {
    camera.updateWorldMatrix(true, false);
    camera.getWorldPosition(this.cameraPosition);
    this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.matrix);
    const wanted: Array<{ entry: ResidentEntry; distance: number }> = [];
    let visible = 0;
    for (const entry of this.entries) {
      const distance = Math.max(0, entry.chunk.bounds.distanceToPoint(this.cameraPosition));
      this.preloadBounds.copy(entry.chunk.bounds);
      this.preloadBounds.radius += this.frustumMargin;
      // Nearby offscreen objects can cast shadows into the visible playfield.
      const needed =
        distance < this.range * (entry.visual ? 1.1 : 1) &&
        (distance < 65 || this.frustum.intersectsSphere(this.preloadBounds));
      if (needed) {
        entry.lastNeeded = now;
        if (entry.visual) {
          entry.visual.root.visible = true;
          visible++;
        } else wanted.push({ entry, distance });
      } else if (entry.visual) {
        entry.visual.root.visible = false;
        if (distance >= this.keepWithin && now - entry.lastNeeded >= this.graceSec) {
          entry.visual.root.removeFromParent();
          entry.visual.dispose();
          entry.visual = null;
          this.evicted++;
        }
      }
    }
    wanted.sort((a, b) => a.distance - b.distance);
    // After a jump (a warp to a start, the top of a lift) a whole
    // neighbourhood is missing at once: catch up faster than the trickle
    // that normal riding needs.
    const budget =
      wanted.length > this.buildsPerUpdate * 4 ? this.buildsPerUpdate * 3 : this.buildsPerUpdate;
    let built = 0;
    for (const { entry } of wanted) {
      if (built >= budget) break;
      const visual = entry.chunk.create();
      if (!visual) continue;
      entry.visual = visual;
      this.root.add(visual.root);
      visual.root.visible = true;
      this.created++;
      built++;
      visible++;
    }
    this.snapshot = {
      total: this.entries.length,
      resident: this.entries.filter((e) => e.visual).length,
      visible,
      queued: Math.max(0, wanted.length - built),
      created: this.created,
      evicted: this.evicted,
    };
  }
  dispose(): void {
    for (const entry of this.entries)
      if (entry.visual) {
        entry.visual.root.removeFromParent();
        entry.visual.dispose();
        entry.visual = null;
        this.evicted++;
      }
    this.snapshot = { ...this.snapshot, resident: 0, visible: 0, queued: 0, evicted: this.evicted };
  }
  stats(): ResidencyStats {
    return { ...this.snapshot };
  }
}
