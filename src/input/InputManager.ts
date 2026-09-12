import { isActionsActive, type InputSource } from './InputSource';
import { zeroActions } from './InputSource';
import {
  createInputSnapshot,
  clampAxis,
  clamp01,
  type InputSnapshot,
} from '../simulation/state/InputSnapshot';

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
    snapshot.moveRight = clampAxis(merged.moveRight);
    snapshot.moveForward = clampAxis(merged.moveForward);
    snapshot.heelPressure = clamp01(merged.heelPressure);
    snapshot.toePressure = clamp01(merged.toePressure);
    snapshot.brake = clamp01(merged.brake);
    snapshot.tuck = clamp01(merged.tuck);
    snapshot.jump = merged.jump;
    snapshot.jumpPressed = merged.jump && !this.previousJump;

    this.previousJump = merged.jump;
    this.seq += 1;
    return snapshot;
  }

  dispose(): void {
    for (const source of this.sources) source.dispose?.();
    this.sources.length = 0;
  }
}
