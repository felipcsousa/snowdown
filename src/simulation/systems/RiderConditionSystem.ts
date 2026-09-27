import { smoothstep01, type SnowboardTuning, DEFAULT_TUNING } from '../tuning/SnowboardTuning';
import type { PlayerState } from '../state/PlayerState';
import type { RiderCondition } from '../state/RiderCondition';
import { wrapPi } from '../math';

/**
 * Pure fall-trigger evaluation (P8). Extensible: future obstacle/collision
 * falls are new clauses here, nothing else changes.
 *
 * Hard-landing signal (the P8 audit): `prev.velocity` is the LAST AIRBORNE
 * readback — captured before this tick's physics contact resolution —
 * projected onto the landing normal. Reading post-contact `curr.velocity.y`
 * (the old detector) saw the resolved ≈0 velocity and missed real impacts.
 * Normal projection keeps steep landings matched with forward speed soft
 * (the kicker stays landable) while flat drops still count as hard.
 */
export function evaluateFallTriggers(
  prev: Readonly<PlayerState>,
  curr: Readonly<PlayerState>,
  instabilitySec: number,
  tuning: SnowboardTuning,
): boolean {
  if (!prev.grounded && curr.grounded) {
    const impact = -(
      prev.velocity.x * curr.groundNormal.x +
      prev.velocity.y * curr.groundNormal.y +
      prev.velocity.z * curr.groundNormal.z
    );
    if (impact >= tuning.fallImpactMs) return true;
  }
  // Obstacle crash (trees, rocks, buildings): horizontal speed wiped out in
  // a single tick — no snowboard force can brake that hard.
  // Landing ticks are judged by the impact clause above only.
  if (prev.grounded) {
    const prevH = Math.hypot(prev.velocity.x, prev.velocity.z);
    const currH = Math.hypot(curr.velocity.x, curr.velocity.z);
    if (prevH - currH >= tuning.crashSpeedDropMs) return true;
  }
  return instabilitySec >= tuning.fallSkidMinSec;
}

/** Sustained unstable-skid condition (edge catch at speed), 0 or dt per tick. */
function skidInstability(curr: Readonly<PlayerState>, tuning: SnowboardTuning): boolean {
  if (!curr.grounded) return false;
  const speed = Math.hypot(curr.velocity.x, curr.velocity.y, curr.velocity.z);
  return (
    speed >= tuning.fallSkidMinSpeedMs &&
    Math.abs(curr.board.slipAngleDeg) >= tuning.fallSkidSlipDeg &&
    curr.board.skidRatio >= tuning.fallSkidRatioMin
  );
}

const STAND_UP_REALIGN_RAD = (100 * Math.PI) / 180;

/**
 * Getting up after a wipeout, the rider squares the board to the line of
 * travel (or the fall line when stopped) — never back up facing uphill or
 * sideways, which the edge model would read as an instant skid-out.
 */
export function standUpAligned(player: PlayerState, fallHeading: number | null = null): void {
  const vx = player.velocity.x;
  const vz = player.velocity.z;
  if (Math.hypot(vx, vz) > 1.5) {
    const travel = Math.atan2(vx, -vz);
    const off = wrapPi(travel - player.yaw);
    // Only a board left facing backwards is squared up; sideways is kept
    // (the rider steers out of it — the edge model handles recovery).
    if (Math.abs(off) > STAND_UP_REALIGN_RAD) player.yaw = travel;
    return;
  }
  const n = player.groundNormal;
  // Fall line = horizontal part of the ground normal (downhill direction).
  if (Math.hypot(n.x, n.z) <= 0.02) {
    if (fallHeading !== null) player.yaw = fallHeading;
    return;
  }
  const fallLine = Math.atan2(n.x, -n.z);
  // P16: stopped riders get up facing where they were going (their line),
  // unless that points back uphill — then down the fall line.
  player.yaw =
    fallHeading !== null && Math.abs(wrapPi(fallHeading - fallLine)) <= STAND_UP_REALIGN_RAD
      ? fallHeading
      : fallLine;
}

/** Control authority of a condition: full, none, or a smooth recovery ramp. */
export function controlAuthorityOf(
  condition: RiderCondition,
  conditionSec: number,
  tuning: SnowboardTuning,
): number {
  if (condition === 'RIDING') return 1;
  if (condition === 'FALLEN') return 0;
  return smoothstep01(conditionSec, tuning.fallDownSec * 0.3, tuning.fallRecoverSec);
}

/**
 * Rider condition FSM (P8): RIDING → FALLEN → RECOVERING → RIDING.
 * Deterministic, tick-driven; timers are plain state on PlayerState. The
 * transport transition (boarding a lift) resets the condition via reset().
 */
export class RiderConditionSystem {
  private instabilitySec = 0;
  /** Travel heading when the rider went down (resume direction). */
  private fallHeading: number | null = null;

  constructor(private readonly tuning: SnowboardTuning = DEFAULT_TUNING) {}

  /** Called after surface follow, before mountain systems, while RIDING. */
  update(prev: Readonly<PlayerState>, curr: PlayerState, dtSec: number, forcedFall = false): void {
    curr.conditionSec += dtSec;

    switch (curr.condition) {
      case 'RIDING':
        this.instabilitySec = skidInstability(curr, this.tuning) ? this.instabilitySec + dtSec : 0;
        if (forcedFall || evaluateFallTriggers(prev, curr, this.instabilitySec, this.tuning)) {
          const v = prev.velocity;
          this.fallHeading = Math.hypot(v.x, v.z) > 2 ? Math.atan2(v.x, -v.z) : null;
          this.transition(curr, 'FALLEN');
        }
        break;
      case 'FALLEN':
        if (curr.conditionSec >= this.tuning.fallDownSec) {
          this.transition(curr, 'RECOVERING');
          standUpAligned(curr, this.fallHeading);
        }
        break;
      case 'RECOVERING':
        if (curr.conditionSec >= this.tuning.fallRecoverSec) {
          this.transition(curr, 'RIDING');
        }
        break;
    }

    curr.controlAuthority = controlAuthorityOf(curr.condition, curr.conditionSec, this.tuning);
  }

  /** Lift/board transitions clear any fall (transport owns the body then). */
  reset(player: PlayerState): void {
    this.instabilitySec = 0;
    this.transition(player, 'RIDING');
    player.controlAuthority = 1;
  }

  private transition(player: PlayerState, condition: RiderCondition): void {
    player.condition = condition;
    player.conditionSec = 0;
    if (condition === 'FALLEN') this.instabilitySec = 0;
  }
}
