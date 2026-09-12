/**
 * Raw actions read from one device, before merging. Analog values in [-1, 1].
 */
export interface RawActions {
  moveForward: number;
  moveRight: number;
  jump: boolean;
  brake: boolean;
  tuck: boolean;
}

export interface InputSource {
  readonly name: string;
  sample(): RawActions;
  dispose?(): void;
}

export function zeroActions(): RawActions {
  return { moveForward: 0, moveRight: 0, jump: false, brake: false, tuck: false };
}

export function isActionsActive(actions: RawActions): boolean {
  return (
    Math.abs(actions.moveForward) > 0.01 ||
    Math.abs(actions.moveRight) > 0.01 ||
    actions.jump ||
    actions.brake ||
    actions.tuck
  );
}
