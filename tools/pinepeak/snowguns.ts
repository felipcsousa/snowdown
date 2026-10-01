import { bakePinePeakSync } from '../../src/app/pinepeakBake';
export function main() {
  const { scenery } = bakePinePeakSync();
  console.log(
    JSON.stringify(
      {
        total: scenery.snowguns.length,
        spots: scenery.snowguns.map(({ kind, pisteId, x, z }) => ({
          kind,
          pisteId,
          x: Math.round(x),
          z: Math.round(z),
        })),
      },
      null,
      2,
    ),
  );
}
