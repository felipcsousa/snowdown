import { INPUT_TUNING } from './InputTuning';
import { zeroActions, type InputSource, type RawActions } from './InputSource';

/** Buttons the on-screen controls can hold down. */
export type TouchButton = 'jump' | 'tuck' | 'interact' | 'liftSkip';

const LATCHED: readonly TouchButton[] = ['jump', 'interact', 'liftSkip'];

/**
 * Touch device as an InputSource. Holds no DOM: the on-screen controls
 * (ui/TouchControls) feed it a virtual stick and button presses, and the
 * InputManager samples it like the keyboard or a gamepad — same smoothing,
 * same ownership rules, same simulation path.
 *
 * One thumb does the riding: sideways steers, forward leans on the nose and
 * skates by itself when the board is nearly stopped, back brakes.
 */
export class TouchInput implements InputSource {
  readonly name = 'touch';
  private stickX = 0;
  private stickY = 0;
  private speedMs = 0;
  /** When the current run of skate pushes began (ms; NaN: not pushing). */
  private skateSince = Number.NaN;
  private readonly held = new Set<TouchButton>();
  /** Taps shorter than one sample still reach the simulation as an edge. */
  private readonly latched = new Set<TouchButton>();

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** Virtual stick, each axis −1..1: x steers (right +); y < 0 is forward
   *  (nose weight, skating when slow), y > 0 is back (brake). */
  setStick(x: number, y: number): void {
    this.stickX = Math.max(-1, Math.min(1, x));
    this.stickY = Math.max(-1, Math.min(1, y));
  }

  /** Rider speed (m/s): decides whether "forward" also skates. */
  setSpeed(speedMs: number): void {
    this.speedMs = speedMs;
  }

  press(button: TouchButton): void {
    this.held.add(button);
    if (LATCHED.includes(button)) this.latched.add(button);
  }

  release(button: TouchButton): void {
    this.held.delete(button);
  }

  /** `dtSec` is ignored: touch actions are instantaneous stick/button
   *  positions, there is nothing to ramp. */
  sample(_dtSec?: number): RawActions {
    const actions = zeroActions();
    actions.moveRight =
      Math.sign(this.stickX) * Math.pow(Math.abs(this.stickX), INPUT_TUNING.touchSteerGamma);
    actions.moveForward = Math.min(0, this.stickY);
    actions.brake = Math.max(0, this.stickY);
    actions.tuck = this.held.has('tuck') ? 1 : 0;
    actions.jump = this.held.has('jump') || this.latched.has('jump');
    actions.interact = this.held.has('interact') || this.latched.has('interact');
    actions.liftSkipToTop = this.held.has('liftSkip') || this.latched.has('liftSkip');
    actions.skate = this.skatePulse();
    this.latched.clear();
    return actions;
  }

  /** Rhythmic taps of the skate action while the thumb pushes forward on a
   *  slow board; the first push lands on the first sample. */
  private skatePulse(): boolean {
    const t = INPUT_TUNING;
    if (this.stickY > -t.touchSkateStick || this.speedMs > t.touchSkateBelowMs) {
      this.skateSince = Number.NaN;
      return false;
    }
    const now = this.now();
    if (Number.isNaN(this.skateSince)) this.skateSince = now;
    return (now - this.skateSince) % t.touchSkatePeriodMs < t.touchSkateHoldMs;
  }

  reset(): void {
    this.stickX = this.stickY = 0;
    this.skateSince = Number.NaN;
    this.held.clear();
    this.latched.clear();
  }
}
