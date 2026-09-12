import { keyboardActions } from './InputMap';
import type { InputSource, RawActions } from './InputSource';
import { zeroActions } from './InputSource';

/** Keyboard device source. The only place keyboard DOM events are read. */
export class KeyboardInput implements InputSource {
  readonly name = 'keyboard';
  private readonly pressed = new Set<string>();

  constructor(
    private readonly target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window,
  ) {
    this.onKeyDown = (e) => {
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

  sample(): RawActions {
    return this.pressed.size > 0 ? keyboardActions(this.pressed) : zeroActions();
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onKeyDown);
    this.target.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('blur', this.onBlur);
    this.pressed.clear();
  }
}
