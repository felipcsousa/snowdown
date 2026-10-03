import { gamepadActions, type GamepadLike } from './InputMap';
import type { InputSource, RawActions } from './InputSource';
import { zeroActions } from './InputSource';
import { INPUT_TUNING } from './InputTuning';

/**
 * Gamepad device source. The only place navigator.getGamepads is polled.
 * First connected pad wins; on (re)connect the resting stick bias is
 * calibrated from the first INPUT_TUNING.biasSampleCount samples (averaged
 * per axis and subtracted before the deadzone, so drift never walks).
 */
export class GamepadInput implements InputSource {
  readonly name = 'gamepad';

  private padIndex: number | null = null;
  /** Calibrated per-axis resting bias (raw axis units). */
  private readonly bias: [number, number] = [0, 0];
  private readonly biasSum: [number, number] = [0, 0];
  private biasSamples = 0;

  constructor(
    private readonly navigatorRef: Pick<Navigator, 'getGamepads'> = navigator,
    private readonly deadzone: number = INPUT_TUNING.deadzone,
  ) {}

  /** `dtSec` is ignored: the pad reports instantaneous stick/button state,
   *  there is nothing to ramp. */
  sample(_dtSec?: number): RawActions {
    const pads = this.navigatorRef.getGamepads();
    for (let index = 0; index < pads.length; index++) {
      const pad = pads[index];
      if (!pad) continue;
      if (!pad.connected) continue;
      if (index !== this.padIndex) this.beginCalibration(index);
      return this.samplePad(pad);
    }
    this.padIndex = null; // disconnected — recalibrate on the next connect
    return zeroActions();
  }

  /** Starts a fresh resting-bias calibration for a (new) pad slot. */
  private beginCalibration(index: number): void {
    this.padIndex = index;
    this.biasSum[0] = 0;
    this.biasSum[1] = 0;
    this.biasSamples = 0;
  }

  private samplePad(pad: GamepadLike): RawActions {
    if (this.biasSamples < INPUT_TUNING.biasSampleCount) {
      this.biasSum[0] += pad.axes[0] ?? 0;
      this.biasSum[1] += pad.axes[1] ?? 0;
      this.biasSamples += 1;
      if (this.biasSamples === INPUT_TUNING.biasSampleCount) {
        this.bias[0] = this.biasSum[0] / this.biasSamples;
        this.bias[1] = this.biasSum[1] / this.biasSamples;
      }
      // Still measuring the resting stick: no actions until calibrated.
      return zeroActions();
    }
    return gamepadActions(pad, this.deadzone, this.bias);
  }
}
