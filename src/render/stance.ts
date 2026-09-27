/**
 * Front foot (presentation only — the physics board is symmetric). Regular
 * rides left foot forward, goofy right foot forward. Persisted per browser.
 */
export type Stance = 'regular' | 'goofy';

const KEY = 'snowdown.stance';

export function loadStance(): Stance {
  try {
    return window.localStorage.getItem(KEY) === 'goofy' ? 'goofy' : 'regular';
  } catch {
    return 'regular';
  }
}

export function saveStance(stance: Stance): void {
  try {
    window.localStorage.setItem(KEY, stance);
  } catch {
    // storage blocked: the choice lasts for this session only
  }
}

/**
 * Which edge the rider's BODY is on. The simulation's edge sign is
 * geometric (positive = right rail down); a goofy rider faces the left rail,
 * and riding switch (rendered turned 180°) flips it again.
 */
export function bodyEdgeSign(stance: Stance, switchRiding: boolean): 1 | -1 {
  return (stance === 'goofy') !== switchRiding ? -1 : 1;
}
