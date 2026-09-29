import { bakePinePeakTerrain } from '../../src/simulation/mountain/pinepeak/pinepeakTerrain';
import { buildPinePeakMountain } from '../../src/simulation/mountain/pinepeak/pinepeakMountain';
import { placePinePeakScenery } from '../../src/render/mountain/pinepeak/pinepeakWorld';
export function main(): void {
  let t = performance.now();
  const terrain = bakePinePeakTerrain();
  console.log('bake', (performance.now() - t).toFixed(0), 'ms');
  t = performance.now();
  const m = buildPinePeakMountain(terrain);
  console.log('mountain', (performance.now() - t).toFixed(0), 'ms');
  t = performance.now();
  const s = placePinePeakScenery(m);
  console.log(
    'scenery',
    (performance.now() - t).toFixed(0),
    'ms',
    'trees',
    s.trees.core.length,
    s.trees.far.length,
    'rocks',
    s.rocks.length,
    'collider tris',
    s.obstacles.indices.length / 3,
  );
}
