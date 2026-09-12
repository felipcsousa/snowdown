import { isActionsActive, type InputSource } from './InputSource';
import { zeroActions } from './InputSource';
import { createInputSnapshot, type InputSnapshot } from '../simulation/state/InputSnapshot';

/**
 * Merges device sources into serializable InputSnapshots with edge detection.
 * Priority: the first source with active intent wins (keyboard > gamepad).
 */
export class InputManager {
  private seq = 0;
  private previousJump = false;

  constructor(private readonly sources: InputSource[]) {}

  sample(): InputSnapshot {
    const merged = zeroActions();
    for (const source of this.sources) {
      const actions = source.sample();
      if (isActionsActive(actions)) {
        Object.assign(merged, actions);
        break;
      }
    }

    const snapshot = createInputSnapshot(this.seq);
    snapshot.moveForward = merged.moveForward;
    snapshot.moveRight = merged.moveRight;
    snapshot.jump = merged.jump;
    snapshot.jumpPressed = merged.jump && !this.previousJump;
    snapshot.brake = merged.brake;
    snapshot.tuck = merged.tuck;

    this.previousJump = merged.jump;
    this.seq += 1;
    return snapshot;
  }

  dispose(): void {
    for (const source of this.sources) source.dispose?.();
    this.sources.length = 0;
  }
}
