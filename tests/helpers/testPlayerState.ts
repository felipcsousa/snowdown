import { createPlayerState } from '../../src/simulation/state/PlayerState';
import type { PlayerState } from '../../src/simulation/state/PlayerState';

/**
 * Test fixture over the production factory: resting at (0,1,0) but already
 * sliding (velocity −Z), ground point at the origin. Field defaults live in
 * PlayerState.testPlayerState — this wrapper only adds the historical
 * fixture values and the Partial overrides ergonomics.
 */
export function testPlayerState(overrides: Partial<PlayerState> = {}): PlayerState {
  const base = createPlayerState({ x: 0, y: 1, z: 0 });
  base.velocity.z = -10;
  base.groundPoint = { x: 0, y: 0, z: 0 };
  return { ...base, ...overrides };
}
