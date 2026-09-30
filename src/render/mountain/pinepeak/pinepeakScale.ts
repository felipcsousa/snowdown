/**
 * Two scales, one stylised size for everything a person touches (P22).
 *
 * The mountain is drawn at real scale (great sense of amplitude from above),
 * but at ground level real-size people and furniture read tiny next to a
 * 10 m chalet. Everything human-scale — crowd figures, café sets, benches,
 * snowmen, board racks, the fire pit, the toboggans — is therefore drawn at
 * this ONE multiplier.
 *
 * Deliberately NOT scaled: buildings and vehicles (1.0), the lifts, chairs and
 * stations (contract-bound: the rope, the boarding gate and the rider's seat
 * are simulated at true size) and the player's own rider (1.0).
 */
export const PROP_SCALE = 1.2;

/**
 * Wildlife is the one exception (a true-size fox is a two-pixel speck from
 * the piste it is meant to be spotted from): a modest, shared cap.
 */
export const WILDLIFE_SCALE = 1.4;
