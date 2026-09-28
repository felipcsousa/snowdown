import type { PlayerState } from '../../simulation/state/PlayerState';
import { RECOVER_ANIM_SEC, SHAKE_ANIM_SEC, type RiderAnimInput } from './riderAnimation';

/**
 * Stateful rider presentation over one rendered frame (the frame-glue twin
 * of riderAnimation.ts's pure state→weights mapping): the trick rotations,
 * the riding-switch detector, the boardslide blend, the fall/landing pulses
 * that shape the animation input, and the carve-spray / board-track
 * scalars. Everything time-based lives HERE so Renderer.render() stays
 * orchestration and this state machine is unit-testable.
 */

/** Held-frame visual inputs (the controls GameApp sampled for the frame). */
export interface RiderFrameInput {
  brake: number;
  tuck: number;
  skatePulse: number;
  steer: number;
  /** Nose/tail weight along travel (−1 back … +1 forward). */
  fore?: number;
}

/** Local avatar rotations for the frame, applied in this order. */
export interface RiderFrameRotations {
  /** Yaw about the board-up axis: the trick spin. */
  yawRad: number;
  /** Pitch about the board's lateral axis (+ = backflip). */
  pitchRad: number;
  /** Boardslide: the board swings across the jib box. */
  slideYawRad: number;
}

/** Spray and board-track drivers for the frame. */
export interface RiderFrameFeedback {
  /** Carve/skid spray strength (unclamped; 0 = none). */
  sprayStrength: number;
  /** Fraction of the spray thrown as a tall curtain (loaded carve). */
  sprayCurtain: number;
  /** Snow puffs while the rider shakes the snow off (RECOVERING window). */
  shakePuffs: boolean;
  /** The board leaves a track this frame (on the ground, riding, not seated). */
  trailContact: boolean;
  /** Track-width driver: 1 while a body slides, else the brake amount. */
  trailBrake: number;
}

export interface RiderFrame {
  rot: RiderFrameRotations;
  /** Riding tail-first (blend past half). */
  ridingSwitch: boolean;
  /** 0..1 eased switch blend (drives the switch posture). */
  switchBlend: number;
  anim: RiderAnimInput;
  feedback: RiderFrameFeedback;
}

export class RiderPresentation {
  /** Riding switch (tail-first) with hysteresis so a skid through sideways
   *  never flickers. */
  private switchRiding = false;
  private switchBlend = 0;
  /** 0..1 boardslide yaw blend (jib boxes). */
  private slideBlend = 0;
  /** Which edge put the rider down (sampled on the fall tick). */
  private fallSide: 'toe' | 'heel' = 'heel';
  /** 0..1 landing absorption pulse (decays after touchdown). */
  private landingPulse = 0;

  frame(
    prev: Readonly<PlayerState>,
    curr: Readonly<PlayerState>,
    seated: boolean,
    input: Readonly<RiderFrameInput>,
    dtSec: number,
  ): RiderFrame {
    // Trick spin (presentation of the TrickSystem state): rotate about the
    // board-up axis; the physical board yaw is untouched.
    const yawRad = curr.trickSpinRad !== 0 ? -curr.trickSpinRad : 0;
    // Riding switch (tail-first): the rider stays planted on the board as it
    // is — the body shows it (head over the shoulder, shoulders opened toward
    // travel, a taller, stiffer stance: riderBodyDynamics). Turning the whole
    // rider around used to read as riding forward and visibly un-spun every
    // landed 180.
    const hv = Math.hypot(curr.velocity.x, curr.velocity.z);
    const along =
      (curr.velocity.x * curr.boardForward.x + curr.velocity.z * curr.boardForward.z) /
      Math.max(1e-3, hv);
    if (!seated && !curr.onFoot && curr.grounded && hv > 2) {
      if (along < -0.6) this.switchRiding = true;
      else if (along > 0.2) this.switchRiding = false;
    }
    if (seated || curr.onFoot) this.switchRiding = false;
    this.switchBlend +=
      ((this.switchRiding ? 1 : 0) - this.switchBlend) * Math.min(1, dtSec * 5);
    // Flip about the board's lateral axis (+ = backflip: head goes back).
    const pitchRad = curr.trickFlipRad !== 0 ? curr.trickFlipRad : 0;
    // Boardslide: on a jib the board swings across the box (eased in/out).
    const slideTarget = curr.jibSec > 0 ? 1 : 0;
    this.slideBlend += (slideTarget - this.slideBlend) * Math.min(1, dtSec * 12);
    const slideYawRad = this.slideBlend > 0.001 ? (Math.PI / 2) * this.slideBlend : 0;

    // Which edge put the rider down (sampled on the fall tick) and a landing
    // absorption pulse sized by the touchdown's vertical speed.
    if (curr.condition === 'FALLEN' && prev.condition !== 'FALLEN') {
      this.fallSide = prev.board.edgeAngleDeg > 5 ? 'toe' : 'heel';
    }
    if (curr.grounded && !prev.grounded && prev.airtimeSec > 0.2) {
      this.landingPulse = Math.max(
        this.landingPulse,
        Math.min(1, Math.abs(prev.velocity.y) / 7),
      );
    }
    this.landingPulse = Math.max(0, this.landingPulse - dtSec * 3.5);

    const speedMs = Math.hypot(curr.velocity.x, curr.velocity.y, curr.velocity.z);
    const anim: RiderAnimInput = {
      seated,
      condition: curr.condition,
      conditionSec: curr.conditionSec,
      grounded: curr.grounded,
      airtimeSec: curr.airtimeSec,
      grabbing: curr.trickGrabSec > 0,
      grab: curr.trickGrab,
      speedMs,
      edgeAngleDeg: curr.board.edgeAngleDeg,
      edgePressure: curr.board.edgePressure,
      brake: input.brake,
      tuck: input.tuck,
      skatePulse: input.skatePulse,
      steer: input.steer,
      fallSide: this.fallSide,
      landing: this.landingPulse,
      onFoot: curr.onFoot,
      skid: curr.board.skidRatio,
      verticalSpeedMs: curr.velocity.y,
      heightAboveGround: curr.distanceFromGround,
      spinRad: curr.trickSpinRad,
      weightFore: input.fore ?? 0,
      roughness: curr.surfaceRoughness,
      switchBlend: this.switchBlend,
      popCharge: Math.min(1, curr.popChargeSec / 0.45),
      landingGrade: curr.landingGrade,
      jibBalance: curr.jibBalance,
      onJib: curr.jibSec > 0,
    };

    // Carve spray: powder kicked from the board tail while edging at speed.
    // Proportional: a flat glide barely dusts, a loaded carve throws a
    // curtain outward, a skid/brake fans a low wide spray.
    const carve = Math.min(1, Math.abs(curr.board.edgeAngleDeg) / 50);
    const slide = Math.min(1, Math.max(curr.board.skidRatio, input.brake));
    const speedK = Math.min(1, Math.max(0, (speedMs - 4) / 10));
    const feedback: RiderFrameFeedback = {
      sprayStrength:
        curr.grounded && !curr.onFoot ? speedK * (0.12 + 0.5 * carve + 0.6 * slide) : 0,
      sprayCurtain: curr.grounded
        ? speedK * Math.pow(carve, 1.3) * (0.5 + 0.5 * curr.board.edgePressure) * (1 - slide)
        : 0,
      shakePuffs:
        curr.condition === 'RECOVERING' &&
        curr.conditionSec > RECOVER_ANIM_SEC &&
        curr.conditionSec < RECOVER_ANIM_SEC + SHAKE_ANIM_SEC * 0.9,
      trailContact: curr.grounded && !seated && !curr.onFoot,
      trailBrake: curr.condition === 'FALLEN' ? 1 : input.brake,
    };

    return {
      rot: { yawRad, pitchRad, slideYawRad },
      ridingSwitch: this.switchBlend > 0.5,
      switchBlend: this.switchBlend,
      anim,
      feedback,
    };
  }
}
