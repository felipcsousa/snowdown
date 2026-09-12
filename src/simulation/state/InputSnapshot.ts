/**
 * Intent expressed by the player for one sample, in game terms (no device
 * concepts). Fully serializable: the ordered stream of snapshots is the
 * authoritative input for replay and future networking.
 */
import type { Vec3 } from './Vec3';

export interface InputSnapshot {
  /** Monotonic sequence number, incremented per sample. */
  seq: number;
  /** Analog intent: forward = +1 … backward = -1. */
  moveForward: number;
  /** Analog intent: right = +1 … left = -1. */
  moveRight: number;
  /** Jump held during this sample. */
  jump: boolean;
  /** Edge-detected press: true only on the transition to pressed. */
  jumpPressed: boolean;
  brake: boolean;
  tuck: boolean;
}

export function createInputSnapshot(seq = 0): InputSnapshot {
  return {
    seq,
    moveForward: 0,
    moveRight: 0,
    jump: false,
    jumpPressed: false,
    brake: false,
    tuck: false,
  };
}

/** True when the snapshot expresses any active intent (used to pick input sources). */
export function isInputActive(input: InputSnapshot): boolean {
  return (
    Math.abs(input.moveForward) > 0.01 ||
    Math.abs(input.moveRight) > 0.01 ||
    input.jump ||
    input.brake ||
    input.tuck
  );
}

/**
 * Unit desired-direction vector in world space (Y=0) implied by the analog
 * intent, or null when there is no directional intent. Used by debug gizmos
 * (desired steering vector) and later by steering systems.
 */
export function desiredDirection(input: InputSnapshot): Vec3 | null {
  const x = input.moveRight;
  const forward = input.moveForward;
  const z = forward === 0 ? 0 : -forward; // evita -0 na serialização
  const len = Math.hypot(x, z);
  if (len < 1e-4) return null;
  return { x: x / len, y: 0, z: z / len };
}
