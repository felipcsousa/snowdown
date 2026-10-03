import type { BodyHandle, PhysicsWorld } from '../../physics/PhysicsWorld';
import type { InputSnapshot } from '../state/InputSnapshot';
import type { PlayerState } from '../state/PlayerState';

/** Hold the skate button this long to strap out / in (s). */
export const STRAP_HOLD_SEC = 0.5;
/** Unstrapping is refused above this horizontal speed (m/s). */
const STRAP_OUT_MAX_SPEED_MS = 3.5;
/** On-foot speed (m/s): a brisk jog — at a 1.7 m/s stroll, crossing the
 *  village plaza on foot took a minute of holding one key. */
export const WALK_SPEED_MS = 3.6;
/** Turn rate toward the stick direction (rad/s): about-face in ~0.45 s. */
const WALK_TURN_RATE = 7;
/** Stick magnitude below this is no walking intent. */
const WALK_DEADZONE = 0.15;

/**
 * On-foot mode (P17): the unstrapped rider — the peer of the snowboard
 * control path while `player.onFoot`. Owns the strap hold state machine
 * (a tap stays a skate push; a HOLD toggles the bindings) and the walking
 * kinematics. Walking is kinematic: velocity is set every tick (no sliding
 * when idle), the board never leaves the rider's frame (edge/skid zeroed).
 */
export class OnFootSystem {
  private strapHoldSec = 0;
  private strapLatched = false;

  constructor(
    private readonly physics: Pick<PhysicsWorld, 'setLinvel'>,
    private readonly body: BodyHandle,
  ) {}

  /**
   * Strap in / out for one riding tick (a lift ride never calls this — it
   * always straps the rider back in). Returns the effective on-foot state
   * after the tick.
   */
  strap(input: Readonly<InputSnapshot>, player: PlayerState, dtSec: number): boolean {
    const held = input.skate;
    this.strapHoldSec = held ? this.strapHoldSec + dtSec : 0;
    if (!held) this.strapLatched = false;
    if (this.strapLatched || this.strapHoldSec < STRAP_HOLD_SEC) return player.onFoot;
    this.strapLatched = true;
    if (player.onFoot) {
      player.onFoot = false;
      return false;
    }
    const speed = Math.hypot(player.velocity.x, player.velocity.z);
    if (player.grounded && player.condition === 'RIDING' && speed < STRAP_OUT_MAX_SPEED_MS) {
      player.onFoot = true;
      this.physics.setLinvel(this.body, { x: 0, y: player.velocity.y, z: 0 });
    }
    return player.onFoot;
  }

  /**
   * Puts the rider back on the board and drops any strap-hold progress: a
   * warp (Simulation.warpTo, the "back to the start" retry) hands the body
   * over mid-hold, and the hold must not carry across the mountain — the
   * leftover progress would unstrap the rider again one tick after spawning.
   */
  reset(player: PlayerState): void {
    this.strapHoldSec = 0;
    this.strapLatched = false;
    player.onFoot = false;
  }

  /**
   * Walking kinematics for one tick, third-person style: WASD is a
   * direction relative to the camera (`viewYaw`; the rider's own facing
   * when absent) — W away from the camera, S toward it, A/D across. The
   * rider turns toward that direction and always walks the way they face
   * (never backwards); the stride waits for the turn (cos of what is
   * left). Kinematic (velocity set every tick, no sliding when idle);
   * uphill slows the stride and walls stop it.
   */
  walk(input: Readonly<InputSnapshot>, player: PlayerState, dtSec: number): void {
    const fwd = -input.moveForward; // W = nose weight (−1) = forward
    const side = input.moveRight;
    const mag = Math.min(1, Math.hypot(fwd, side));
    let speed = 0;
    if (mag > WALK_DEADZONE) {
      const view =
        input.viewYaw !== undefined && Number.isFinite(input.viewYaw) ? input.viewYaw : player.yaw;
      // View frame: forward (sin, −cos), right (cos, sin).
      const wx = Math.sin(view) * fwd + Math.cos(view) * side;
      const wz = -Math.cos(view) * fwd + Math.sin(view) * side;
      const target = Math.atan2(wx, -wz);
      let diff = target - player.yaw;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      const step = WALK_TURN_RATE * dtSec;
      player.yaw += Math.max(-step, Math.min(step, diff));
      player.yaw = Math.atan2(Math.sin(player.yaw), Math.cos(player.yaw));
      const left = Math.abs(diff) - Math.min(step, Math.abs(diff));
      speed = WALK_SPEED_MS * mag * Math.max(0, Math.cos(left));
    }
    const dirX = Math.sin(player.yaw);
    const dirZ = -Math.cos(player.yaw);
    // Uphill component of the stride along the fall line (normal's slope).
    const n = player.groundNormal;
    const uphill = -(dirX * n.x + dirZ * n.z);
    if (uphill > 0) speed *= Math.max(0.25, 1 - uphill * 1.8);
    const vy = Math.min(player.velocity.y, 0);
    this.physics.setLinvel(this.body, { x: dirX * speed, y: vy, z: dirZ * speed });
    player.board.edgeAngleDeg = 0;
    player.board.skidRatio = 0;
  }
}
