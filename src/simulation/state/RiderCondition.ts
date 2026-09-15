/**
 * Rider condition FSM (P8): the physical state of the rider, independent of
 * the board mechanics. RIDING → FALLEN (down: control suspended, velocity
 * slides/damps naturally) → RECOVERING (control authority ramps back) →
 * RIDING. No ragdoll — this gates control authority and reads as a HUD/render
 * state. Owned by RiderConditionSystem; observed by RunStats and the UI.
 */
export type RiderCondition = 'RIDING' | 'FALLEN' | 'RECOVERING';
