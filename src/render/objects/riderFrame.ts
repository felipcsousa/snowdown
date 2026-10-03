import type { PlayerState } from '../../simulation/state/PlayerState';
import type { TransportState } from '../../simulation/state/TransportState';
import type { Vec3 } from '../../simulation/state/Vec3';
import { lerpVec3 } from '../../simulation/state/interpolation';
import type { RiderAnimInput } from './riderAnimation';
import type {
  RiderFrame as RiderPresentationFrame,
  RiderFrameFeedback,
  RiderFrameRotations,
} from './riderPresentation';

/**
 * Pure composition of one rendered rider frame (architecture candidate #6,
 * option B "pure plan + thin applier"): everything the renderer's rider block
 * decides — the interpolated position, the chair seat frame, the pose basis
 * and bank, the rotation order, the board-clearance flag — is computed HERE
 * as a plain value (RiderFramePlan), and Renderer.render() applies it
 * verbatim. No three.js, no state, no avatar reads: same inputs, same plan,
 * bit for bit. The stateful twin (switch/boardslide blends, fall pulses,
 * animation input) stays in riderPresentation.ts; the allocation idiom
 * matches it — a fresh plan object per frame, like RiderFrame.
 */

/** The rider's own place on a chair: one end of it (m off its middle, toward
 *  the chair's right), so whoever boards with them takes the other end.
 *  (Moved verbatim from Renderer.ts with this refactor.) */
export const PLAYER_SEAT_SIDE_M = 0.52;

/** Seat frame up: the chair sits the rider level. The Renderer scratch this
 *  constant replaces was never written after init. Treat as immutable. */
const SEAT_UP: Vec3 = { x: 0, y: 1, z: 0 };

/** Presentation-only bank; board frame itself follows the ground normal. */
// r39: 0.62 -> 0.72 rad and full bank at 50° (was 60°) — the reference rider
// carves with ~30° of body lean at mid edge angles; the sim's carve pulses
// peak ~35°, which must read aggressive, not upright.
const MAX_BANK_RAD = 0.72;

/** The controls GameApp sampled for the frame (Renderer.render's `input`). */
export interface RiderDriveInput {
  brake: number;
  skate: number;
  tuck?: number;
  steer?: number;
  /** Nose/tail weight along travel (−1 back … +1 forward). */
  fore?: number;
}

/**
 * Positive edge loads the +X rail: local Z rotation must be negative.
 * (Moved verbatim from Renderer.ts; the clamp inlines three's
 * `MathUtils.clamp(x, -1, 1)` — `Math.max(-1, Math.min(1, x))`, the exact
 * same double arithmetic, so riderFrame.ts needs no three.js import.)
 */
export function bankingFromEdge(edgeAngleDeg: number, grounded: boolean): number {
  return -Math.max(-1, Math.min(1, edgeAngleDeg / 50)) * MAX_BANK_RAD * (grounded ? 1 : 0.4);
}

/**
 * Seated on the chair: by lift status while riding the rope, by the phase
 * kind the sim publishes while boarding / unloading — no rendering-side
 * thresholds to keep in step (shared by the applier and the plan so the
 * predicate exists exactly once).
 */
export function riderSeated(transport: Readonly<TransportState>): boolean {
  return transport.status === 'ON_LIFT' || transport.phaseKind === 'seated';
}

/**
 * Two pushes with the back foot on the way to the loading line: the 1→0
 * sawtooth over the skate-in window's progress (0 in every other phase).
 * The applier calls this BEFORE pres.frame to build the frame's skatePulse.
 */
export function boardingSkatePulse(transport: Readonly<TransportState>): number {
  return transport.phaseKind === 'skate-in' ? 1 - ((transport.phaseT * 2) % 1) : 0;
}

/**
 * One rendered rider frame as a value. Fields appear in application order —
 * the applier walks them top to bottom:
 *
 *  1. `avatar.setSeated(seated)`
 *  2. `avatar.setPose(pose.position, pose.lateral, pose.up, pose.forward,
 *     pose.leanRad, pose.edgePressure, pose.speed, pose.grounded,
 *     pose.controlAuthority, pose.drive)`
 *  3. local rotations — `rot`, in that interface's field order, each under
 *     its documented guard
 *  4. `avatar.setAnimState(anim)`
 *  5. `avatar.setOnFoot(onFoot)`
 *  6. `avatar.updateSkinned(dt)` — the applier's frame delta; not a plan field
 *  7. `if (clearBoard) avatar.clearBoardSurface(probe)` — the probe is
 *     applier state
 *
 * and the later spray / board-track passes read `feedback`.
 */
export interface RiderFramePlan {
  /** Applier 1 — sit down / stand up. */
  seated: boolean;
  /** The chair seat frame while seated (null off it): where the rider is
   *  drawn (`at`), and the basis they are posed on (`forward`/`right`/`up`).
   *  Diagnostic view of step 2's seat branch — `pose` already resolves it. */
  seat: { at: Vec3; forward: Vec3; right: Vec3; up: Vec3 } | null;
  /** Applier 2 — the setPose arguments, in signature order. */
  pose: {
    /** setPose #1 — the seat offset while it is non-zero (`side > 0`, the
     *  exact guard the renderer applied; at blend 0 it is numerically the
     *  body position anyway), else the interpolated body position. */
    position: Vec3;
    /** setPose #2 (board right) — seat right on the chair, board lateral off. */
    lateral: Vec3;
    /** setPose #3 (board up). */
    up: Vec3;
    /** setPose #4 (board forward). */
    forward: Vec3;
    /** setPose #5 — bankingFromEdge(edgeAngleDeg * controlAuthority,
     *  grounded): a fallen rider loses banking (controlAuthority is 0 while
     *  FALLEN, ramps back in RECOVERING) and the board flattens onto the snow. */
    leanRad: number;
    /** setPose #6. */
    edgePressure: number;
    /** setPose #7 — hypot(velocity). */
    speed: number;
    /** setPose #8. */
    grounded: boolean;
    /** setPose #9. */
    controlAuthority: number;
    /** setPose #10 — the frame's control inputs, verbatim (undefined ok). */
    drive: RiderDriveInput | undefined;
  };
  /** Applier 3 — pres.rot passthrough. Fields listed IN application order:
   *  `yawRad` (`!== 0` → rotateY), `pitchRad` (`!== 0` → rotateX),
   *  `slideYawRad` (`> 0`, strictly — → rotateY), `fallSpinRad` (`!== 0` →
   *  rotateY), `fallRollRad` (`!== 0` → applyTumbleRoll). The guards are the
   *  applier's contract; the plan carries the raw values. */
  rot: RiderFrameRotations;
  /** Applier 4 — pres.anim passthrough. */
  anim: RiderAnimInput;
  /** Applier 5. */
  onFoot: boolean;
  /** Applier 7 — grounded && !onFoot && !seated (the probe check is the
   *  applier's). */
  clearBoard: boolean;
  /** The spray / board-track passes (post-applier). */
  feedback: RiderFrameFeedback;
}

export interface RiderFrameArgs {
  /** Sim tick before this one (position source at alpha 0). */
  previous: Readonly<PlayerState>;
  /** Sim tick drawn this frame. */
  current: Readonly<PlayerState>;
  /** What the transport is doing right now (seated source). */
  transport: Readonly<TransportState>;
  /** Render interpolation factor 0..1 between the two ticks. */
  alpha: number;
  /** The frame's control inputs, passed through as setPose's drive. */
  input: RiderDriveInput | undefined;
  /** The presentation state machine's output this frame. */
  pres: Readonly<RiderPresentationFrame>;
  /** The avatar's seat settle 0..1, read back AFTER setSeated (the smoothing
   *  belongs to the avatar) — sizes the seat offset while keeping this pure. */
  seatBlend: number;
  /** The applier's seat-right scratch: refreshed from `current.yaw` every
   *  seated frame and KEPT otherwise. The seat offset always builds from it —
   *  deliberately stale through the stand-up decay (seatBlend > 0 after
   *  `seated` went false), so the rider glides from the chair seat back onto
   *  the body position exactly as the renderer's own scratch always did. */
  seatRight: Readonly<Vec3>;
}

/**
 * Composes the frame plan. Fresh object per frame (the RiderPresentation
 * idiom); vector fields alias the inputs where today's setPose call passed
 * those same references (board basis), and are fresh where the old code
 * wrote a scratch first (position, seat frame).
 */
export function riderFrame(args: RiderFrameArgs): RiderFramePlan {
  const { previous, current, transport, alpha, input, pres, seatBlend, seatRight } = args;
  const seated = riderSeated(transport);
  // The interpolated body position. The applier keeps its own scratch copy
  // for the camera/sun/spray/trail passes; recomputing it here keeps the
  // plan self-contained and the interpolation unit-testable.
  const position = lerpVec3(previous.position, current.position, alpha, { x: 0, y: 0, z: 0 });
  // Seat offset: the body position pushed toward the rider's end of the
  // chair, scaled by how far they have settled onto it — applied whenever it
  // is non-zero, even off the chair (the stand-up decay; see seatRight).
  const side = PLAYER_SEAT_SIDE_M * seatBlend;
  const at =
    side > 0
      ? { x: position.x + seatRight.x * side, y: position.y, z: position.z + seatRight.z * side }
      : null;
  let seat: RiderFramePlan['seat'] = null;
  if (seated) {
    // The chair heading (the sim leaves the board frame stale on the chair):
    // forward = travel, right = across the chair, level up.
    const yaw = current.yaw;
    seat = {
      at: at ?? position,
      forward: { x: Math.sin(yaw), y: 0, z: -Math.cos(yaw) },
      right: { x: Math.cos(yaw), y: 0, z: Math.sin(yaw) },
      up: SEAT_UP,
    };
  }
  return {
    // 1 — sit down / stand up.
    seated,
    seat,
    // 2 — the pose: seat basis on the chair, board basis off it; the drawn
    // position takes the seat offset whenever it is non-zero.
    pose: {
      position: at ?? position,
      lateral: seat ? seat.right : current.boardLateral,
      up: seat ? seat.up : current.boardUp,
      forward: seat ? seat.forward : current.boardForward,
      leanRad: bankingFromEdge(
        current.board.edgeAngleDeg * current.controlAuthority,
        current.grounded,
      ),
      edgePressure: current.board.edgePressure,
      speed: Math.hypot(current.velocity.x, current.velocity.y, current.velocity.z),
      grounded: current.grounded,
      controlAuthority: current.controlAuthority,
      drive: input,
    },
    // 3 — trick/fall rotations, passthrough (see RiderFramePlan.rot for the
    // application order and the guards).
    rot: pres.rot,
    // 4 / 5 — animation input and the on-foot flag.
    anim: pres.anim,
    onFoot: current.onFoot,
    // 7 — the deck clears the snow only while riding it.
    clearBoard: current.grounded && !current.onFoot && !seated,
    // Post passes — carve spray and board track.
    feedback: pres.feedback,
  };
}
