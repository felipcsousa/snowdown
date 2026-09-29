import type { MountainDefinition } from '../simulation/mountain/MountainDefinition';
import type { WorldSetup } from '../simulation/Simulation';
import type { Renderer } from '../render/Renderer';
import type { PisteInfo, TokenInfo } from '../simulation/game/GameSession';
import type { MinimapLandmark } from '../ui/Minimap';
import type { TrailMapSource } from '../ui/TrailMapOverlay';

/**
 * PinePeak data and world assembly consumed by GameApp. The bundle owns the
 * terrain collider, scenery, lift visuals and game content.
 */
export interface MountainBundle {
  /** Authoritative gameplay metadata (pistes, lifts, regions, spawns). */
  readonly definition: MountainDefinition;
  /** Arena builder handed straight to `SimulationOptions.worldSetup`. */
  readonly worldSetup: WorldSetup;
  /**
   * Adds PinePeak visuals after the Simulation exists. `chairCountOf` reads
   * per-lift chair counts from the live LiftSystem.
   */
  attach(renderer: Renderer, chairCountOf: (liftId: string) => number): void;
  /** Medal targets, pickups and map landmarks. */
  readonly game?: {
    pistes: PisteInfo[];
    tokens: TokenInfo[];
    landmarks: MinimapLandmark[];
    /** Trail-map altitude of world y = 0 and metres per world metre. */
    altitude: { baseM: number; scale: number };
    /** Per-piste length / average pitch for the trail-map legend. */
    pisteStats: Record<string, { lengthM: number; avgDeg: number }>;
    /** Lazily drawn trail map (M key). */
    trailMap(): TrailMapSource;
  };
}
