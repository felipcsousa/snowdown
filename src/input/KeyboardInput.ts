import { keyBindings, keyboardActions } from './InputMap';
import type { InputSource, RawActions } from './InputSource';
import { INPUT_TUNING } from './InputTuning';

/** Analog actions the keyboard ramps (0→1 attack on press, 1→0 on release). */
const RAMP_FIELDS = [
  'moveForward',
  'moveRight',
  'heelPressure',
  'toePressure',
  'brake',
  'tuck',
] as const;
type RampField = (typeof RAMP_FIELDS)[number];

/** `includes` with a widened code (the const bindings use literal types). */
function binds(codes: readonly string[], code: string): boolean {
  return codes.includes(code);
}

/**
 * Keyboard device source. The only place keyboard DOM events are read.
 *
 * Two timing services keep keyboard input from feeling binary or losing taps:
 *  - Edge latch: discrete keydowns (jump/skate/interact e controles de lift)
 *    are latched in the event handler, so a tap fully between two rAF samples
 *    still reports one pressed sample (consumed by the next sample()).
 *  - Analog ramp: press/release ramp each analog action over
 *    INPUT_TUNING.keyboardAttackMs/keyboardReleaseMs, approximating the
 *    analog feel (brief taps give partial values).
 */
export class KeyboardInput implements InputSource {
  readonly name = 'keyboard';
  private readonly pressed = new Set<string>();
  /** Keydown edges latched between samples (one sample each). */
  private latchedJump = false;
  private latchedSkate = false;
  private latchedInteract = false;
  private latchedLiftSpeed = false;
  private latchedLiftSkip = false;
  /** Current ramped value of each analog action. */
  private readonly ramp: Record<RampField, number> = {
    moveForward: 0,
    moveRight: 0,
    heelPressure: 0,
    toePressure: 0,
    brake: 0,
    tuck: 0,
  };

  constructor(
    private readonly target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window,
  ) {
    this.onKeyDown = (e) => {
      if (!e.repeat) {
        if (binds(keyBindings.jump, e.code)) this.latchedJump = true;
        if (binds(keyBindings.skate, e.code)) this.latchedSkate = true;
        if (binds(keyBindings.interact, e.code)) this.latchedInteract = true;
        if (binds(keyBindings.liftSpeed, e.code)) this.latchedLiftSpeed = true;
        if (binds(keyBindings.liftSkip, e.code)) this.latchedLiftSkip = true;
      }
      this.pressed.add(e.code);
    };
    this.onKeyUp = (e) => {
      this.pressed.delete(e.code);
    };
    this.onBlur = () => this.pressed.clear();
    this.target.addEventListener('keydown', this.onKeyDown);
    this.target.addEventListener('keyup', this.onKeyUp);
    this.target.addEventListener('blur', this.onBlur);
  }

  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onBlur: () => void;

  sample(dtSec: number = 1 / 60): RawActions {
    const target = keyboardActions(this.pressed);
    const actions: RawActions = {
      ...target,
      // Latched edges survive keyups that happen between samples.
      jump: target.jump || this.latchedJump,
      skate: target.skate || this.latchedSkate,
      interact: target.interact || this.latchedInteract,
      liftSpeedToggle: target.liftSpeedToggle || this.latchedLiftSpeed,
      liftSkipToTop: target.liftSkipToTop || this.latchedLiftSkip,
    };
    this.latchedJump = false;
    this.latchedSkate = false;
    this.latchedInteract = false;
    this.latchedLiftSpeed = false;
    this.latchedLiftSkip = false;

    const attackRate = 1000 / INPUT_TUNING.keyboardAttackMs; // 1/s
    const releaseRate = 1000 / INPUT_TUNING.keyboardReleaseMs; // 1/s
    for (const field of RAMP_FIELDS) {
      this.ramp[field] = rampStep(this.ramp[field], target[field], attackRate, releaseRate, dtSec);
      actions[field] = this.ramp[field];
    }
    return actions;
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onKeyDown);
    this.target.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('blur', this.onBlur);
    this.pressed.clear();
  }
}

/**
 * One ramp step toward the binary target: attack rate while magnitude grows,
 * release rate while it falls (sign flips release through zero first).
 */
function rampStep(
  current: number,
  target: number,
  attackRate: number,
  releaseRate: number,
  dtSec: number,
): number {
  if (current === target) return current;
  const releasing =
    current !== 0 &&
    (Math.sign(current) !== Math.sign(target) || Math.abs(current) > Math.abs(target));
  const step = (releasing ? releaseRate : attackRate) * dtSec;
  return current < target ? Math.min(target, current + step) : Math.max(target, current - step);
}
