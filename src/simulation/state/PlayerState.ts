import type { BoardState } from './BoardState';
import type { RiderCondition } from './RiderCondition';
import type { Vec3 } from './Vec3';

/**
 * Player observables. Everything here is measured/computed inside the
 * simulation tick so telemetry, debug overlay and scenarios see identical
 * values. The snowboard model itself lives in SnowboardPhysicsSystem
 * (docs/PHYSICS.md).
 */
export interface PlayerState {
  position: Vec3;
  velocity: Vec3;
  /** Facing direction around the Y axis, radians (0 = −Z, + = turning right). */
  yaw: number;
  grounded: boolean;
  board: BoardState;

  /** Normal of the last surface touched. Kept while airborne for reference. */
  groundNormal: Vec3;
  /** Contact point of the central probe ray (vertical projection). */
  groundPoint: Vec3;
  /** Height of the capsule above the probed surface (m; 0 when grounded). */
  distanceFromGround: number;
  /** Angle between groundNormal and world up, degrees. 0 = flat. */
  slopeAngleDeg: number;
  /** Seconds since the last grounded tick (0 when grounded). */
  airtimeSec: number;

  /** Board frame in world space (unit vectors). */
  boardForward: Vec3;
  boardLateral: Vec3;
  /** Board up axis: aligns to surfaceNormal when grounded, freezes in air. */
  boardUp: Vec3;

  /** Rider condition FSM (P8): RIDING → FALLEN → RECOVERING → RIDING. */
  condition: RiderCondition;
  /** Seconds inside the current condition. */
  conditionSec: number;
  /** 0..1 — how much board control the rider has right now (0 = down). */
  controlAuthority: number;
  /** Feel-only terrain roughness 0..1 from the probe (grip/drag feedback). */
  surfaceRoughness: number;
  /** Skate push cooldown countdown (s). */
  skateCooldownSec: number;
  /** Airborne trick spin (rad, signed) — presentation + landing check only;
   *  the physical board yaw is untouched (TrickSystem). */
  trickSpinRad: number;
  /** Seconds of grab held during the current air. */
  trickGrabSec: number;
  /** Which grab the current air holds (chosen when the grab starts). */
  trickGrab: TrickGrab;
  /** Airborne flip about the board's lateral axis (rad; + = backflip). */
  trickFlipRad: number;
  /** Seconds sliding the current jib box (0 = not on a jib). */
  jibSec: number;
  /** Unstrapped, walking with the board under the arm. */
  onFoot: boolean;
  /** Seconds the pop has been loaded (jump held, P20); 0 = not loading. */
  popChargeSec: number;
  /** Last trick landing's quality 0..1 (−1 = none yet) and its grade. */
  landingQuality: number;
  landingGrade: LandingGrade;
  /** Jib balance −1..1 (0 = centred; |1| = falling off). 0 off a jib. */
  jibBalance: number;
  /** What the rider is doing on the jib right now. */
  jibStyle: JibStyle;
}

export type TrickGrab = 'none' | 'indy' | 'nose' | 'tail' | 'method';
export type LandingGrade = 'none' | 'stomped' | 'clean' | 'sketchy' | 'crash';
export type JibStyle = 'none' | '50-50' | 'boardslide' | 'nose-press' | 'tail-press';

/**
 * Production defaults: resting at `spawn`, board flat, frame facing −Z.
 * The field literal below is THE schema default — tests derive their
 * fixtures from it instead of re-declaring fields.
 */
export function createPlayerState(spawn: Vec3): PlayerState {
  return {
    position: { ...spawn },
    velocity: { x: 0, y: 0, z: 0 },
    yaw: 0,
    grounded: false,
    board: {
      edgeSide: 'none',
      edgeAngleDeg: 0,
      edgePressure: 0,
      grip: 0,
      skidRatio: 0,
      turnRadius: 0,
      boardHeadingDeg: 0,
      velocityHeadingDeg: 0,
      slipAngleDeg: 0,
    },
    groundNormal: { x: 0, y: 1, z: 0 },
    groundPoint: { ...spawn },
    distanceFromGround: 0,
    slopeAngleDeg: 0,
    airtimeSec: 0,
    boardForward: { x: 0, y: 0, z: -1 },
    boardLateral: { x: 1, y: 0, z: 0 },
    boardUp: { x: 0, y: 1, z: 0 },
    condition: 'RIDING',
    conditionSec: 0,
    controlAuthority: 1,
    surfaceRoughness: 0,
    skateCooldownSec: 0,
    trickSpinRad: 0,
    trickGrabSec: 0,
    trickGrab: 'none',
    trickFlipRad: 0,
    jibSec: 0,
    onFoot: false,
    popChargeSec: 0,
    landingQuality: -1,
    landingGrade: 'none',
    jibBalance: 0,
    jibStyle: 'none',
  };
}

/** Copies src into dst, reusing dst's allocations (hot path: once per tick). */
export function copyPlayerState(dst: PlayerState, src: PlayerState): void {
  copyVec(dst.position, src.position);
  copyVec(dst.velocity, src.velocity);
  dst.yaw = src.yaw;
  dst.grounded = src.grounded;
  const b = src.board;
  const db = dst.board;
  db.edgeSide = b.edgeSide;
  db.edgeAngleDeg = b.edgeAngleDeg;
  db.edgePressure = b.edgePressure;
  db.grip = b.grip;
  db.skidRatio = b.skidRatio;
  db.turnRadius = b.turnRadius;
  db.boardHeadingDeg = b.boardHeadingDeg;
  db.velocityHeadingDeg = b.velocityHeadingDeg;
  db.slipAngleDeg = b.slipAngleDeg;
  copyVec(dst.groundNormal, src.groundNormal);
  copyVec(dst.groundPoint, src.groundPoint);
  dst.distanceFromGround = src.distanceFromGround;
  dst.slopeAngleDeg = src.slopeAngleDeg;
  dst.airtimeSec = src.airtimeSec;
  copyVec(dst.boardForward, src.boardForward);
  copyVec(dst.boardLateral, src.boardLateral);
  copyVec(dst.boardUp, src.boardUp);
  dst.condition = src.condition;
  dst.conditionSec = src.conditionSec;
  dst.controlAuthority = src.controlAuthority;
  dst.surfaceRoughness = src.surfaceRoughness;
  dst.skateCooldownSec = src.skateCooldownSec;
  dst.trickSpinRad = src.trickSpinRad;
  dst.trickGrabSec = src.trickGrabSec;
  dst.trickGrab = src.trickGrab;
  dst.trickFlipRad = src.trickFlipRad;
  dst.jibSec = src.jibSec;
  dst.onFoot = src.onFoot;
  dst.popChargeSec = src.popChargeSec;
  dst.landingQuality = src.landingQuality;
  dst.landingGrade = src.landingGrade;
  dst.jibBalance = src.jibBalance;
  dst.jibStyle = src.jibStyle;
}

function copyVec(dst: Vec3, src: Vec3): void {
  dst.x = src.x;
  dst.y = src.y;
  dst.z = src.z;
}
