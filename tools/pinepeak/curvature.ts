/** Convex-crest audit: where does the groomed surface launch a rider at v? */
import { bakePinePeakTerrain } from '../../src/simulation/mountain/pinepeak/pinepeakTerrain';
import { sampleCurve } from '../../src/simulation/mountain/pinepeak/pinepeakTerrain';

export function main(): void {
  const terrain = bakePinePeakTerrain();
  const v = 20;
  for (const profile of terrain.pisteProfiles) {
    const pts = sampleCurve(
      profile.samples.map((p) => ({ x: p.x, z: p.z })),
      2,
    );
    const h = pts.map((p) => terrain.heightAt(p.x, p.z));
    const W = 4; // ±8 m
    let worst = 0;
    let worstAt = 0;
    let crests = 0;
    for (let i = W; i < h.length - W; i++) {
      const g1 = (h[i]! - h[i - W]!) / (2 * W);
      const g2 = (h[i + W]! - h[i]!) / (2 * W);
      const kappa = (g1 - g2) / (2 * W); // >0 convex (grade steepening downhill)
      const launch = (kappa * v * v) / 9.81;
      if (launch > 1) crests++;
      if (launch > 1.1 && launch >= (h[i - 1] !== undefined ? 0 : 0)) {
        const g0 = (h[i - 1]! - h[i - 1 - W]!) / (2 * W);
        const g3 = (h[i - 1 + W]! - h[i - 1]!) / (2 * W);
        const prevLaunch = (((g0 - g3) / (2 * W)) * v * v) / 9.81;
        const g4 = (h[i + 1]! - h[i + 1 - W]!) / (2 * W);
        const g5 = (h[i + 1 + W]! - h[i + 1]!) / (2 * W);
        const nextLaunch = (((g4 - g5) / (2 * W)) * v * v) / 9.81;
        if (launch >= prevLaunch && launch >= nextLaunch) {
          const prof = profile.samples.reduce((b, q) =>
            Math.hypot(q.x - pts[i]!.x, q.z - pts[i]!.z) <
            Math.hypot(b.x - pts[i]!.x, b.z - pts[i]!.z)
              ? q
              : b,
          );
          console.log(
            `   crest ${profile.id} s=${i * 2} launch ${launch.toFixed(2)} at (${pts[i]!.x.toFixed(0)}, ${pts[i]!.z.toFixed(0)}) surf ${h[i]!.toFixed(1)} prof ${prof.y.toFixed(1)}`,
          );
        }
      }
      if (launch > worst) {
        worst = launch;
        worstAt = i * 2;
      }
    }
    // Also micro roughness: residual vs 20 m moving average.
    let rough = 0;
    for (let i = 5; i < h.length - 5; i++) {
      let avg = 0;
      for (let k = -5; k <= 5; k++) avg += h[i + k]!;
      avg /= 11;
      rough = Math.max(rough, Math.abs(h[i]! - avg));
    }
    console.log(
      `${profile.id.padEnd(16)} worst v²κ/g ${worst.toFixed(2)} at ${worstAt} m · crest samples>1: ${crests} · max residual ${rough.toFixed(2)} m`,
    );
  }
}
