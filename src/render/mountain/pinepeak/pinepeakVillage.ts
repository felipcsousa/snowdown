/**
 * Base Village: alpine chalets (stone plinth, timber walls, balconies, deep
 * snow-loaded gable roofs, warm lit windows), the big central lodge and the
 * clock-tower chapel. The plaza's north half stays open — every piste
 * finishes there and the Summit Express loads at its north-east corner.
 * One merged mesh per material; each building also yields a collider box.
 *
 * The old single file is four modules, re-exported here under the same names
 * so no import changes:
 *
 *   villageLayout           the lots: specs, ground, collider boxes
 *   villageChaletGeometry   the procedural buildings' art + contact solids
 *   villageGlass            the panes' daylight sky gradient (skyGlass)
 *   villageBatch            template/atlas painting, per-sector merged meshes
 *   plazaLife               the square's street lamps and placeholder people
 */

export {
  villageBuildings,
  villageModelOf,
  villageModelScale,
  type BuildingFilter,
  type BuildingFootprint,
  type VillageBuilding,
} from './villageLayout';
export { WINDOW_DAY_COLOR, WINDOW_DUSK_COLOR } from './villageGlass';
export {
  buildVillage,
  villageCollisionGeometry,
  type TemplatePart,
  type VillageModels,
  type VillageVisuals,
} from './villageBatch';
export { buildPlazaLife, plazaLampPositions, type PlazaSpot } from './plazaLife';
