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
 * geometric (positive = right rail down); a goofy rider (the regular rig
 * mirrored across its chest axis) faces the left rail. Riding switch does NOT
 * flip it: the rider stays planted on the board as it is, only the travel
 * direction reverses (the switch posture lives in riderBodyDynamics).
 */
export function bodyEdgeSign(stance: Stance): 1 | -1 {
  return stance === 'goofy' ? -1 : 1;
}

/**
 * Sense of a rotation about the vertical in the rider's body frame: the goofy
 * mirror reverses it (a counter-clockwise spin reads clockwise to the rig).
 */
export function bodyYawSign(stance: Stance): 1 | -1 {
  return stance === 'goofy' ? -1 : 1;
}
