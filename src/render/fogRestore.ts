import type * as THREE from 'three';

/** Overview fog range (F5): the overview camera sits kilometers from the
 *  massif, so the near fog band must be pushed out to see the whole thing. */
export const OVERVIEW_FOG_NEAR = 2500;
export const OVERVIEW_FOG_FAR = 16000;

/**
 * Idempotent save/restore of the scene fog for the F5 overview camera
 * (P12.1 C). The renderer calls `setEnabled` EVERY frame — so the switch
 * must act only on real state transitions: re-entering while already active
 * would re-save the overview range as if it were the original, and leaving
 * the overview would then "restore" the wrong values.
 *
 * Pure logic over a THREE.Fog (no WebGL) — unit-tested headless; the
 * Renderer delegates to it.
 */
export class FogRestore {
  private enabled = false;
  private savedNear = 0;
  private savedFar = 0;
  private hasSave = false;

  constructor(private readonly fog: THREE.Fog) {}

  setEnabled(next: boolean): void {
    if (next === this.enabled) return; // idempotent: only transitions act
    this.enabled = next;
    if (next) {
      this.savedNear = this.fog.near;
      this.savedFar = this.fog.far;
      this.hasSave = true;
      this.fog.near = OVERVIEW_FOG_NEAR;
      this.fog.far = OVERVIEW_FOG_FAR;
    } else if (this.hasSave) {
      this.fog.near = this.savedNear;
      this.fog.far = this.savedFar;
    }
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Re-stashes the normal-camera range directly (used by `setFogRange`):
   * a legitimate change of the normal fog config must survive an F5 round
   * trip. While the overview is ACTIVE only the stash is updated — the live
   * range belongs to the overview until it exits.
   */
  stashRange(near: number, far: number): void {
    this.savedNear = near;
    this.savedFar = far;
    this.hasSave = true;
  }

  /** The stashed normal-camera range (inspection for tests/debug). */
  get stashedRange(): { near: number; far: number } {
    return { near: this.savedNear, far: this.savedFar };
  }
}
