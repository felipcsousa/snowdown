import { isActionsActive, type InputSource, type RawActions } from './InputSource';
import { zeroActions } from './InputSource';
import { INPUT_TUNING } from './InputTuning';
import { clamp01 } from '../simulation/math';
import {
  createInputSnapshot,
  clampAxis,
  type InputSnapshot,
} from '../simulation/state/InputSnapshot';

/** Analog snapshot fields the asymmetric attack/release EMA smooths. */
const SMOOTHED_FIELDS = [
  'moveForward',
  'moveRight',
  'heelPressure',
  'toePressure',
  'brake',
  'tuck',
] as const;
type SmoothedField = (typeof SMOOTHED_FIELDS)[number];

/**
 * Merges device sources into serializable InputSnapshots with edge detection.
 *
 * Device ownership with hysteresis (replaces first-active-wins): only the
 * owning source is merged. A source takes ownership while active
 * (isActionsActive) and keeps it through ownershipHoldMs of continuous
 * idleness, so putting a key down never produces a −1→+1 jump when a stick is
 * held — and the release EMA below has already decayed the owner's values to
 * ~0 before another device can take over.
 */
export class InputManager {
  private seq = 0;
  private previousJump = false;
  private previousSkate = false;
  private previousInteract = false;
  private previousLiftSpeed = false;
  private previousLiftSkip = false;
  private owner: InputSource | null = null;
  /** Seconds the owner has been continuously idle (hysteresis window). */
  private ownerIdleSec = 0;
  /** EMA state, one slot per analog field. */
  private readonly smooth: Record<SmoothedField, number> = {
    moveForward: 0,
    moveRight: 0,
    heelPressure: 0,
    toePressure: 0,
    brake: 0,
    tuck: 0,
  };

  constructor(private readonly sources: InputSource[]) {}

  sample(dtSec: number = 1 / 60): InputSnapshot {
    const merged = this.sampleOwner(dtSec);
    for (const field of SMOOTHED_FIELDS) {
      this.smoothField(field, merged[field], dtSec);
    }

    const snapshot = createInputSnapshot(this.seq);
    snapshot.moveRight = clampAxis(this.smooth.moveRight);
    snapshot.moveForward = clampAxis(this.smooth.moveForward);
    snapshot.heelPressure = clamp01(this.smooth.heelPressure);
    snapshot.toePressure = clamp01(this.smooth.toePressure);
    snapshot.brake = clamp01(this.smooth.brake);
    snapshot.tuck = clamp01(this.smooth.tuck);
    snapshot.jump = merged.jump;
    snapshot.jumpPressed = merged.jump && !this.previousJump;
    snapshot.skate = merged.skate;
    snapshot.skatePressed = merged.skate && !this.previousSkate;
    snapshot.interact = merged.interact;
    snapshot.interactPressed = merged.interact && !this.previousInteract;
    snapshot.liftSpeedPressed = merged.liftSpeedToggle && !this.previousLiftSpeed;
    snapshot.liftSkipPressed = merged.liftSkipToTop && !this.previousLiftSkip;

    this.previousJump = merged.jump;
    this.previousSkate = merged.skate;
    this.previousInteract = merged.interact;
    this.previousLiftSpeed = merged.liftSpeedToggle;
    this.previousLiftSkip = merged.liftSkipToTop;
    this.seq += 1;
    return snapshot;
  }

  reset(): void {
    this.previousJump = this.previousSkate = this.previousInteract = false;
    this.previousLiftSpeed = this.previousLiftSkip = false;
    this.owner = null;
    this.ownerIdleSec = 0;
    for (const key of SMOOTHED_FIELDS) this.smooth[key] = 0;
    for (const source of this.sources) source.reset?.();
  }

  dispose(): void {
    for (const source of this.sources) source.dispose?.();
    this.sources.length = 0;
  }

  /**
   * Samples only the owning source (others stay untouched — sampling would
   * consume their latched edges). Ownership persists through the idle hold,
   * then the first active source in list order takes over.
   */
  private sampleOwner(dtSec: number): RawActions {
    const merged = zeroActions();
    if (this.owner) {
      const actions = this.owner.sample(dtSec);
      if (isActionsActive(actions)) {
        this.ownerIdleSec = 0;
        return actions;
      }
      this.ownerIdleSec += dtSec;
      if (this.ownerIdleSec * 1000 <= INPUT_TUNING.ownershipHoldMs) return actions;
      this.owner = null; // hold expired — ownership is up for grabs below
    }
    for (const source of this.sources) {
      const actions = source.sample(dtSec);
      if (isActionsActive(actions)) {
        this.owner = source;
        this.ownerIdleSec = 0;
        return actions;
      }
    }
    return merged;
  }

  /** Asymmetric EMA: attack rate rising, release rate falling (per second). */
  private smoothField(field: SmoothedField, target: number, dtSec: number): void {
    const current = this.smooth[field];
    const rate =
      Math.abs(target) > Math.abs(current)
        ? INPUT_TUNING.emaAttackRate
        : INPUT_TUNING.emaReleaseRate;
    const alpha = 1 - Math.exp(-rate * dtSec);
    this.smooth[field] = current + (target - current) * alpha;
  }
}
