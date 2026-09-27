import * as THREE from 'three';
import type { PisteDifficulty } from '../simulation/mountain/MountainDefinition';

/**
 * Canonical trail-map palette — the ONE home of difficulty colors (badges,
 * minimap strokes, trail map, piste furniture). The CSS badge classes in
 * style.css mirror these hexes by hand (CSS can't import TS). Muted snow
 * TINTS are a different, deliberate palette and stay in the mesh modules
 * (MeshTerrain/TerrainMesh) and Signs.
 */
const DIFFICULTY_HEX: Record<PisteDifficulty, number> = {
  green: 0x2fae4e,
  blue: 0x1f6fe0,
  red: 0xe0312b,
  black: 0x16181c,
  orange: 0xf28a12,
};

/** CSS form (canvas/DOM consumers: minimap strokes, trail map, legend). */
export function difficultyCss(difficulty: PisteDifficulty): string {
  return `#${DIFFICULTY_HEX[difficulty].toString(16).padStart(6, '0')}`;
}

/** THREE.Color form (scene consumers: piste furniture discs). */
export function difficultyColor(difficulty: PisteDifficulty, out = new THREE.Color()): THREE.Color {
  return out.setHex(DIFFICULTY_HEX[difficulty]);
}
