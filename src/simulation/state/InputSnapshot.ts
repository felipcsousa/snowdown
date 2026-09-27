/**
 * Intent expressed by the player for one sample, in game terms (no device
 * concepts). Fully serializable: the ordered stream of snapshots is the
 * authoritative input for replay and future networking.
 *
 * v3 (P3): analog controls for the two-controller layout. Brake/tuck are
 * amounts in 0..1; heel/toe pressures 0..1; moveForward is the front/back
 * weight axis (−1 nose … +1 tail); moveRight is steering/lean (−1..1).
 *
 * v4 (P7): discrete world actions — interact (board a lift) and dev lift
 * cable controls — with edge detection, so the continuous-mountain loop is
 * fully replayable.
 *
 * v5 (P12.1): every edge field carries the `Pressed` suffix —
 * `liftSpeedPressed`/`liftSkipPressed` (before, the same names as the HELD
 * RawActions fields described a different concept; the edge semantics became
 * load-bearing with the discrete-event queue).
 */
import type { Vec3 } from './Vec3';

export interface InputSnapshot {
  /** Monotonic sequence number, incremented per sample. */
  seq: number;
  /** Steering (Simple) or lean/balance (Pro) axis. */
  moveRight: number;
  /** Front/back weight axis: −1 = nose, +1 = tail. */
  moveForward: number;
  /** Heel edge pressure (Pro direct; Simple hints the assist). */
  heelPressure: number;
  /** Toe edge pressure (Pro direct; Simple hints the assist). */
  toePressure: number;
  /** Brake / skid modifier amount. */
  brake: number;
  /** Tuck amount. */
  tuck: number;
  /** Jump held during this sample. */
  jump: boolean;
  /** Edge-detected press: true only on the transition to pressed. */
  jumpPressed: boolean;
  /** Skate push held during this sample (P8: propulsion on flats). */
  skate: boolean;
  /** Edge-detected skate press. */
  skatePressed: boolean;
  /** Interact held (board a lift when in a boarding zone). */
  interact: boolean;
  /** Edge-detected interact press. */
  interactPressed: boolean;
  /** Edge-detected dev toggle press of lift cable speed (1x ↔ 4x). */
  liftSpeedPressed: boolean;
  /** Edge-detected dev press of skip-to-top for the current lift ride. */
  liftSkipPressed: boolean;
  /**
   * Camera heading (rad, same convention as PlayerState.yaw) when the
   * sample was taken. On foot the move axes are camera-relative (W = away
   * from the camera); absent = relative to the rider's own facing.
   */
  viewYaw?: number;
}

export function createInputSnapshot(seq = 0): InputSnapshot {
  return {
    seq,
    moveForward: 0,
    moveRight: 0,
    heelPressure: 0,
    toePressure: 0,
    brake: 0,
    tuck: 0,
    jump: false,
    jumpPressed: false,
    skate: false,
    skatePressed: false,
    interact: false,
    interactPressed: false,
    liftSpeedPressed: false,
    liftSkipPressed: false,
  };
}

/**
 * Unit desired-direction vector in world space (Y=0) implied by the steering
 * axis, or null when there is no directional intent. Debug-gizmo helper.
 */
export function desiredDirection(input: InputSnapshot): Vec3 | null {
  const x = input.moveRight;
  const forward = input.moveForward;
  const z = forward === 0 ? 0 : -forward; // evita −0 na serialização
  const len = Math.hypot(x, z);
  if (len < 1e-4) return null;
  return { x: x / len, y: 0, z: z / len };
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Clamps to [−1, 1], normalizing −0 to 0. */
export function clampAxis(v: number): number {
  const c = v < -1 ? -1 : v > 1 ? 1 : v;
  return c === 0 ? 0 : c;
}
