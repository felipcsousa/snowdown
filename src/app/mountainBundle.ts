import type { MountainDefinition } from '../simulation/mountain/MountainDefinition';
import type { WorldSetup } from '../simulation/Simulation';
import type { Renderer } from '../render/Renderer';

/**
 * One playable mountain behind a single interface (P12.1 arch review C1 /
 * deepens ADR-016). Builders produce the whole bundle — terrain collider,
 * obstacle colliders, dressing, fog — and the GameApp consumes exactly this:
 * no per-flavor assembly leaks into the composition root. Adding a mountain
 * means adding a builder, not editing GameApp.
 */
export interface MountainBundle {
  /** Authoritative gameplay metadata (pistes, lifts, regions, spawns). */
  readonly definition: MountainDefinition;
  /** Arena builder handed straight to `SimulationOptions.worldSetup`. */
  readonly worldSetup: WorldSetup;
  /**
   * Adds every mountain-flavored object to the scene (terrain, horizon,
   * dressing, peaks, lift visuals, signs, debug view, fog range). Called
   * once after the Simulation exists — `chairCountOf` answers per-lift chair
   * counts from the live LiftSystem.
   */
  attach(renderer: Renderer, chairCountOf: (liftId: string) => number): void;
}
