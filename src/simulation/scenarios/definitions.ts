import type { ScenarioDefinition } from './Scenario';
import { constantInput } from './Scenario';
import { createBootstrapArena } from '../systems/WorldSetup';
import { createGrayboxTrack } from '../systems/GrayboxTrack';
import { quatFromAxisAngle } from '../../physics/PhysicsWorld';
import { FIXED_DT } from '../config';

export interface FlatGroundOptions {
  ticks?: number;
  seed?: number;
}

/** Flat arena, neutral input — baseline for grounding and timing checks. */
export function flatGroundScenario(options: FlatGroundOptions = {}): ScenarioDefinition {
  return {
    name: 'flat-ground',
    seed: options.seed ?? 1,
    ticks: options.ticks ?? 240,
    worldSetup: (physics) => createBootstrapArena(physics),
    input: constantInput(),
  };
}

export interface ConstantSlopeOptions {
  /** Slope angle in degrees (rotation around the X axis; downhill = +Z). */
  angleDeg?: number;
  ticks?: number;
  seed?: number;
}

/**
 * Tilted plane. NOTE: meaningful only with a physics backend that honors body
 * rotation (Rapier). StubPhysicsWorld clamps against an axis-aligned floor.
 */
export function constantSlopeScenario(options: ConstantSlopeOptions = {}): ScenarioDefinition {
  const angleDeg = options.angleDeg ?? 15;
  return {
    name: `constant-slope-${angleDeg}`,
    seed: options.seed ?? 2,
    ticks: options.ticks ?? 240,
    worldSetup: (physics) =>
      createBootstrapArena(physics, {
        ground: { rotation: quatFromAxisAngle({ x: 1, y: 0, z: 0 }, (angleDeg * Math.PI) / 180) },
        playerSpawn: { x: 0, y: 1, z: 0 },
      }),
    input: constantInput(),
  };
}

export interface FreeFallOptions {
  ticks?: number;
  spawnHeight?: number;
  seed?: number;
}

/** No ground at all: pure gravitational fall for integration checks. */
export function freeFallScenario(options: FreeFallOptions = {}): ScenarioDefinition {
  return {
    name: 'free-fall',
    seed: options.seed ?? 3,
    ticks: options.ticks ?? 120,
    worldSetup: (physics) =>
      createBootstrapArena(physics, {
        ground: null,
        playerSpawn: { x: 0, y: options.spawnHeight ?? 10, z: 0 },
      }),
    input: constantInput(),
  };
}

export interface LandingOptions {
  /** Height above the ground at spawn. */
  fallHeight?: number;
  ticks?: number;
  seed?: number;
}

/** High spawn above the flat ground: free fall followed by ground contact. */
export function landingScenario(options: LandingOptions = {}): ScenarioDefinition {
  return {
    name: 'landing',
    seed: options.seed ?? 4,
    ticks: options.ticks ?? 180,
    worldSetup: (physics) =>
      createBootstrapArena(physics, {
        playerSpawn: { x: 0, y: options.fallHeight ?? 8, z: 0 },
      }),
    input: constantInput(),
  };
}

export interface GrayboxTrackOptions {
  ticks?: number;
  seed?: number;
}

/**
 * Full graybox descent: gentle start → long slope → flat → ramp → landing
 * zone. Requires a rotation-aware backend (Rapier) — the stub can't tilt.
 */
export function grayboxTrackScenario(options: GrayboxTrackOptions = {}): ScenarioDefinition {
  return {
    name: 'graybox-track',
    seed: options.seed ?? 5,
    ticks: options.ticks ?? 1800,
    worldSetup: (physics) => createGrayboxTrack(physics),
    input: constantInput(),
  };
}

/** Seconds represented by a tick count at the fixed simulation rate. */
export function ticksToSeconds(ticks: number): number {
  return ticks * FIXED_DT;
}
