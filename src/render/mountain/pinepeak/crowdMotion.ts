/**
 * Shared kinematics for everyone who travels a line (the lift queues, the top
 * stations' chutes, the strollers): accelerate toward a target speed, draw to
 * a halt by the room that is left, ease on the step. Pure — each site keeps
 * its own tuning (passed in as named constants) and its own ends-of-the-line
 * rules.
 */

/** Motion along a line: distance travelled and the speed along it. */
export interface Along {
  s: number;
  speed: number;
}

/** Acceleration limits of a gait (m/s²). */
export interface Gait {
  accel: number;
  decel: number;
}

/**
 * Speed that halts exactly at `roomM` metres of room (m/s): the classic
 * v = √(2·a·d) under `decel`. No room, no speed.
 */
export function stopSpeed(roomM: number, decel: number): number {
  return roomM > 0 ? Math.sqrt(2 * decel * roomM) : 0;
}

/** Speed after one step of easing from `speed` toward `targetSpeed`. */
export function easeToward(
  speed: number,
  targetSpeed: number,
  gait: Gait,
  dt: number,
): number {
  const dv = targetSpeed - speed;
  return speed + (dv > 0 ? Math.min(dv, gait.accel * dt) : Math.max(dv, -gait.decel * dt));
}

/**
 * One step along a line: eases `state.speed` toward `targetSpeed` (fold any
 * cruise cap into it first) and slides `state.s` on by the distance covered,
 * returned so the caller can clamp it to whatever lies ahead.
 */
export function advanceAlong(state: Along, targetSpeed: number, gait: Gait, dt: number): number {
  state.speed = easeToward(state.speed, targetSpeed, gait, dt);
  const move = state.speed * dt;
  state.s += move;
  return move;
}

/**
 * Advances a skate push-cycle (0..1; while the boot is on the snow the stride
 * surges — see skateSurge). `rate` is cycles per second, the site's own:
 * the queue's rises with the rider's speed, a chute's is fixed.
 */
export function pushCycle(push: number, rate: number, dt: number): number {
  return (push + dt * rate) % 1;
}

/**
 * Unit vector left of travel for a unit tangent (tx, tz) in the XZ plane
 * (y up): (tz, −tx). Written into `out` — it runs per rider per frame.
 */
export function leftOfTravel(
  tx: number,
  tz: number,
  out: { x: number; z: number },
): { x: number; z: number } {
  out.x = tz;
  out.z = -tx;
  return out;
}

/** Wraps an angle (rad) to (−π, π]: its shortest signed representation. The
 *  same wrap as simulation/math's `wrapPi`, in the atan2 form the head-turn
 *  and yaw-delta sites had (a dead-exact ±π tie turns the other way — never
 *  a visible distinction). */
export function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}
