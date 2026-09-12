import type { PlayerState } from '../../src/simulation/state/PlayerState';

/**
 * Fresh, fully-populated PlayerState for physics-level tests. Every test gets
 * its own instance (systems mutate the state in place).
 */
export function createPlayerState(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    position: { x: 0, y: 1, z: 0 },
    velocity: { x: 0, y: 0, z: -10 },
    yaw: 0,
    grounded: false,
    board: {
      edgeSide: 'none',
      edgeAngleDeg: 0,
      edgePressure: 0,
      grip: 0,
      skidRatio: 0,
      turnRadius: 0,
      boardHeadingDeg: 0,
      velocityHeadingDeg: 0,
      slipAngleDeg: 0,
    },
    groundNormal: { x: 0, y: 1, z: 0 },
    groundPoint: { x: 0, y: 0, z: 0 },
    distanceFromGround: 0,
    slopeAngleDeg: 0,
    airtimeSec: 0,
    boardForward: { x: 0, y: 0, z: -1 },
    boardLateral: { x: 1, y: 0, z: 0 },
    boardUp: { x: 0, y: 1, z: 0 },
    ...overrides,
  };
}
