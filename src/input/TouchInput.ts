import { zeroActions, type InputSource, type RawActions } from './InputSource';

/** Buttons the on-screen controls can hold down. */
export type TouchButton = 'jump' | 'tuck' | 'interact' | 'liftSkip';

const LATCHED: readonly TouchButton[] = ['jump', 'interact', 'liftSkip'];

/** Below this speed (m/s) pushing the stick forward skates. */
const SKATE_BELOW_MS = 6;
/** Stick travel that counts as "pushing forward". */
const SKATE_STICK = 0.45;
/** One push every this often (ms), held this long (ms): a tap, never the
 *  0.5 s hold that unstraps the board. */
const SKATE_PERIOD_MS = 620;
const SKATE_HOLD_MS = 90;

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

  sample(): RawActions {
    const actions = zeroActions();
    actions.moveRight = this.stickX;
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
    if (this.stickY > -SKATE_STICK || this.speedMs > SKATE_BELOW_MS) {
      this.skateSince = Number.NaN;
      return false;
    }
    const t = this.now();
    if (Number.isNaN(this.skateSince)) this.skateSince = t;
    return (t - this.skateSince) % SKATE_PERIOD_MS < SKATE_HOLD_MS;
  }

  reset(): void {
    this.stickX = this.stickY = 0;
    this.skateSince = Number.NaN;
    this.held.clear();
    this.latched.clear();
  }
}
