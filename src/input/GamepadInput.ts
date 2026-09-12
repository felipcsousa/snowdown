import { gamepadActions } from './InputMap';
import type { InputSource, RawActions } from './InputSource';
import { zeroActions } from './InputSource';

/** Gamepad device source. The only place navigator.getGamepads is polled. */
export class GamepadInput implements InputSource {
  readonly name = 'gamepad';

  constructor(
    private readonly navigatorRef: Pick<Navigator, 'getGamepads'> = navigator,
    private readonly deadzone = 0.15,
  ) {}

  sample(): RawActions {
    const pads = this.navigatorRef.getGamepads();
    for (const pad of pads) {
      if (!pad) continue;
      if (!pad.connected) continue;
      return gamepadActions(pad, this.deadzone);
    }
    return zeroActions();
  }
}
