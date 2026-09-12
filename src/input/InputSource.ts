/**
 * Raw actions read from one device, before merging. Analog where the device
 * allows it; keyboard produces 0/1 values.
 */
export interface RawActions {
  moveForward: number;
  moveRight: number;
  heelPressure: number;
  toePressure: number;
  brake: number;
  tuck: number;
  jump: boolean;
}

export interface InputSource {
  readonly name: string;
  sample(): RawActions;
  dispose?(): void;
}

export function zeroActions(): RawActions {
  return {
    moveForward: 0,
    moveRight: 0,
    heelPressure: 0,
    toePressure: 0,
    brake: 0,
    tuck: 0,
    jump: false,
  };
}

export function isActionsActive(actions: RawActions): boolean {
  return (
    Math.abs(actions.moveForward) > 0.01 ||
    Math.abs(actions.moveRight) > 0.01 ||
    actions.heelPressure > 0.01 ||
    actions.toePressure > 0.01 ||
    actions.brake > 0.01 ||
    actions.tuck > 0.01 ||
    actions.jump
  );
}
