import { clamp01 } from '../state/InputSnapshot';
import { DEFAULT_TUNING, smoothstep01, type SnowboardTuning } from '../tuning/SnowboardTuning';

/**
 * Control-domain types (P3). Both controllers produce the same
 * SnowboardControlIntent; AssistSettings decides how much of it is computed
 * for the player; ResolvedControls is the single input of the physics.
 */

/** What the player expresses, mode-independent. */
export interface SnowboardControlIntent {
  /** Desired steering (Simple) / balance-lean (Pro), −1..1. */
  steering: number;
  /** Heel edge pressure, 0..1. */
  heelEdge: number;
  /** Toe edge pressure, 0..1. */
  toeEdge: number;
  /** Longitudinal weight: −1 = nose, +1 = tail. */
  frontBackWeight: number;
  /** Overall edge pressure commitment, 0..1. */
  pressure: number;
  /** Tuck amount, 0..1 (less drag, less stability). */
  tuck: number;
  /** Brake / skid modifier, 0..1. */
  brake: number;
  /** Pop (jump) edge. */
  pop: boolean;
  /** Pop impulse multiplier (charge + lip timing, P20); 1 = tuning pop. */
  popScale: number;
  /** Skate push edge (P8: propulsion on flats). */
  skate: boolean;
}

/** How much the game plays for the player. Mode presets below. */
export interface AssistSettings {
  /** Assist picks the edge side and target from steering. */
  autoEdgeSelection: boolean;
  /** Assist raises edge pressure to what the demanded turn needs (capped, laggy). */
  autoPressure: boolean;
  /** Assist transfers weight into the turn. */
  autoBalance: boolean;
  /** 0..1 — damps yaw/slip response (beginner stability). */
  turnStabilization: number;
  /** Assist never asks the board to turn faster than its edge can carry the
   *  rider round (plus a little slide): more stick is always more turn. */
  gripLimitedYaw: boolean;
}

export const SIMPLE_ASSIST: AssistSettings = {
  autoEdgeSelection: true,
  autoPressure: true,
  autoBalance: true,
  turnStabilization: 0.65,
  gripLimitedYaw: true,
};

/** Pro keeps a little stabilization (reduced, not zero — playable but raw). */
export const PRO_ASSIST: AssistSettings = {
  autoEdgeSelection: false,
  autoPressure: false,
  autoBalance: false,
  turnStabilization: 0.15,
  gripLimitedYaw: false,
};

export type ControlMode = 'simple' | 'pro';

export const ASSIST_BY_MODE: Record<ControlMode, AssistSettings> = {
  simple: SIMPLE_ASSIST,
  pro: PRO_ASSIST,
};

/** The one and only input of SnowboardPhysicsSystem. */
export interface ResolvedControls {
  /** Desired yaw axis (−1..1) before speed/edge authority. */
  steerYaw: number;
  /** Signed target edge angle (deg). */
  edgeTargetDeg: number;
  /** −1 nose … +1 tail. */
  frontBackWeight: number;
  /** Pressure commitment 0..1 (player/assist). */
  pressure01: number;
  /** Brake/skid modifier 0..1. */
  brake01: number;
  /** Tuck 0..1. */
  tuck01: number;
  /** Pop edge this tick. */
  pop: boolean;
  /** Pop impulse multiplier (P20). */
  popScale: number;
  /** Skate push edge this tick (P8). */
  skate: boolean;
  /** Effective stabilization 0..1 (mode preset, minus tuck tradeoff in physics). */
  stabilization: number;
  /** 0..1 — the yaw demand is held to what the edge's grip can pay
   *  (Simple assist). The brake lets go of it: braking is the skid tool. */
  yawGripLimit01: number;
}

/** Non-optimality knobs of the Simple assist (ADR-013): capped commitment, laggy ramp. */
export const ASSIST_LIMITS = {
  /** autoPressure never exceeds this — full commitment is the player's job. */
  maxAutoPressure: 0.75,
  /** 1/s — auto pressure ramps toward target (timing matters). */
  autoPressureRate: 2.5,
  /** 1/s — auto pressure releases when the turn ends. */
  autoPressureReleaseRate: 4,
  /** Base pressure floor the assist holds while turning. */
  autoPressureBase: 0.35,
  /** Extra pressure per unit steering demand. */
  autoPressurePerSteer: 0.4,
  /** Nose weight the assist adds in a turn, per unit steering (either side). */
  autoBalancePerSteer: 0.25,
  /** Brake input over which the assist lets the edge go (blend, not a step). */
  brakeEdgeReleaseStart: 0.3,
  brakeEdgeReleaseEnd: 0.9,
  /** Pro lean's direct yaw contribution (turning is edge-driven in Pro). */
  proLeanYawFactor: 0.35,
} as const;

export interface ResolveContext {
  mode: ControlMode;
  assist: AssistSettings;
  tuning?: SnowboardTuning;
}

/**
 * Pure intent → resolved-controls conversion. Stateless by design: any
 * assist smoothing lives in the resolver instance that owns run-scoped state
 * (deterministic — Simulation steps it once per tick).
 */
export function resolveControls(
  intent: SnowboardControlIntent,
  ctx: ResolveContext,
): ResolvedControls {
  const maxEdge = (ctx.tuning ?? DEFAULT_TUNING).maxEdgeAngleDeg;
  const steer = Math.max(-1, Math.min(1, intent.steering));

  if (ctx.mode === 'pro') {
    return {
      steerYaw: steer * ASSIST_LIMITS.proLeanYawFactor,
      edgeTargetDeg: (clamp01(intent.toeEdge) - clamp01(intent.heelEdge)) * maxEdge,
      frontBackWeight: intent.frontBackWeight,
      pressure01: Math.max(
        clamp01(intent.heelEdge),
        clamp01(intent.toeEdge),
        clamp01(intent.pressure),
      ),
      brake01: clamp01(intent.brake),
      tuck01: clamp01(intent.tuck),
      pop: intent.pop,
      popScale: intent.popScale,
      skate: intent.skate,
      stabilization: ctx.assist.turnStabilization,
      yawGripLimit01: ctx.assist.gripLimitedYaw ? 1 - clamp01(intent.brake) : 0,
    };
  }

  // Simple: the assist decides edge side, target and weight; pressure is
  // capped+laggy (resolved by the stateful resolver), steering stays direct.
  // The edge tops out where it bites best (past it, grip washes out), and
  // the brake eases it off instead of dropping it.
  const tuning = ctx.tuning ?? DEFAULT_TUNING;
  const assistEdge = Math.min(maxEdge, tuning.excessiveEdgeStartDeg);
  const edgeHold = assistEdgeHold(intent.brake);
  return {
    steerYaw: steer,
    edgeTargetDeg: ctx.assist.autoEdgeSelection ? steer * assistEdge * edgeHold : 0,
    // Nose weight on both sides (−1 = nose): the front of the board bites
    // into the turn. Signed by the steering it used to load the tail on
    // right turns and the nose on left ones.
    frontBackWeight: ctx.assist.autoBalance
      ? -Math.abs(steer) * ASSIST_LIMITS.autoBalancePerSteer
      : 0,
    // Player-expressed pressure (always 0 via live input today); the resolver
    // maxes this with its laggy assist pressure.
    pressure01: clamp01(intent.pressure),
    brake01: clamp01(intent.brake),
    tuck01: clamp01(intent.tuck),
    pop: intent.pop,
    popScale: intent.popScale,
    skate: intent.skate,
    stabilization: ctx.assist.turnStabilization,
    yawGripLimit01: ctx.assist.gripLimitedYaw ? 1 - clamp01(intent.brake) : 0,
  };
}

/** 1 → 0 as the brake comes on: how much of the assist's edge is still held. */
export function assistEdgeHold(brake: number): number {
  return (
    1 -
    smoothstep01(
      clamp01(brake),
      ASSIST_LIMITS.brakeEdgeReleaseStart,
      ASSIST_LIMITS.brakeEdgeReleaseEnd,
    )
  );
}
