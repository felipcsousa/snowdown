import type * as THREE from 'three';

/** Overview fog range (F5): the overview camera sits kilometers from the
 *  massif, so the near fog band must be pushed out to see the whole thing. */
export const OVERVIEW_FOG_NEAR = 2500;
export const OVERVIEW_FOG_FAR = 16000;

/**
 * Owns every fog-range decision for the F5 overview toggle (P12.1 C).
 *
 * The renderer calls `setEnabled` EVERY frame, so the switch must act only
 * on real state transitions: re-entering while already active would re-save
 * the overview range as if it were the original, and leaving the overview
 * would then "restore" the wrong values.
 *
 * Pure logic over a THREE.Fog (no WebGL) — unit-tested headless; the
 * Renderer delegates and never reasons about which range is "live".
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
   * Sets the NORMAL-camera range (Renderer.setFogRange): re-stashes the
   * restore pair and, while the overview is inactive, applies it live.
   * While the overview is ACTIVE only the stash is updated — the live range
   * belongs to the overview until it exits. A legit change of the normal
   * fog config thus survives an F5 round trip either way.
   */
  setNormalRange(near: number, far: number): void {
    this.savedNear = near;
    this.savedFar = far;
    this.hasSave = true;
    if (!this.enabled) {
      this.fog.near = near;
      this.fog.far = far;
    }
  }
}
