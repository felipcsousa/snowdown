/**
 * Raw actions read from one device, before merging. Analog where the device
 * allows it; keyboard produces 0/1 values.
 *
 * Analog amounts (moveForward/moveRight/heelPressure/toePressure/brake/tuck)
 * are normalized 0..1 (axes −1..1) authority figures, comparable across
 * devices AFTER smoothing (InputManager EMA / keyboard ramp): the keyboard
 * ramps 0→1 over INPUT_TUNING.keyboardAttackMs on press, so brief taps give
 * partial values instead of full-deflection steps.
 */
export interface RawActions {
  moveForward: number;
  moveRight: number;
  heelPressure: number;
  toePressure: number;
  brake: number;
  tuck: number;
  jump: boolean;
  /** Skate push (P8: propulsion on flats). */
  skate: boolean;
  /** Contextual interaction (board a lift) — P7. */
  interact: boolean;
  /** Dev lift controls (cable speed / skip to top) — replayable via input stream. */
  liftSpeedToggle: boolean;
  liftSkipToTop: boolean;
}

export interface InputSource {
  readonly name: string;
  /**
   * Samples the device over the last `dtSec` — the REAL frame step, passed
   * by InputManager. No default: ramping devices (keyboard) key their
   * attack/release to it, and a fallback step makes the ramp frame-rate
   * dependent. Momentary devices (touch/gamepad) ignore it.
   */
  sample(dtSec: number): RawActions;
  reset?(): void;
  dispose?(): void;
}

export function zeroActions(): RawActions {
  return {
    moveForward: 0,
    moveRight: 0,
    heelPressure: 0,
    toePressure: 0,
    brake: 0,
    tuck: 0,
    jump: false,
    skate: false,
    interact: false,
    liftSpeedToggle: false,
    liftSkipToTop: false,
  };
}

export function isActionsActive(actions: RawActions): boolean {
  return (
    Math.abs(actions.moveForward) > 0.01 ||
    Math.abs(actions.moveRight) > 0.01 ||
    actions.heelPressure > 0.01 ||
    actions.toePressure > 0.01 ||
    actions.brake > 0.01 ||
    actions.tuck > 0.01 ||
    actions.jump ||
    actions.skate ||
    actions.interact ||
    actions.liftSpeedToggle ||
    actions.liftSkipToTop
  );
}
