import { PISTES } from '../../src/simulation/mountain/pinepeak/pinepeakLayout';
import { ride, world } from '../../tests/helpers/pinepeakAutopilot';

/**
 * Piste flow report: where does a run lose its rhythm?
 *   node tools/pinepeak/run.mjs tools/pinepeak/flow.ts [pisteId]
 * Static: groomed-profile stretches flatter than FLAT_DEG over ≥ 40 m.
 * Dynamic: autopilot stretches below SLOW_KMH for ≥ SLOW_SEC (start excluded).
 */
const FLAT_DEG = 6;
const SLOW_KMH = 25;
const SLOW_SEC = 3;

export async function main(args: string[]): Promise<void> {
  const { mountain } = world();
  const ids = args.length ? args : PISTES.map((p) => p.id);
  for (const id of ids) {
    const profile = mountain.terrain.pisteProfiles.find((p) => p.id === id)!;
    const flats: string[] = [];
    let flatStart = -1;
    const S = profile.samples;
    for (let i = 1; i < S.length; i++) {
      const deg =
        (Math.atan((S[i - 1]!.y - S[i]!.y) / Math.max(0.01, S[i]!.s - S[i - 1]!.s)) * 180) /
        Math.PI;
      const flat = deg < FLAT_DEG;
      if (flat && flatStart < 0) flatStart = i - 1;
      if ((!flat || i === S.length - 1) && flatStart >= 0) {
        const len = S[i]!.s - S[flatStart]!.s;
        if (len >= 40) {
          const drop = S[flatStart]!.y - S[i]!.y;
          flats.push(
            `s ${S[flatStart]!.s.toFixed(0)}–${S[i]!.s.toFixed(0)} (${len.toFixed(0)} m, ${((Math.atan(drop / len) * 180) / Math.PI).toFixed(1)}°)`,
          );
        }
        flatStart = -1;
      }
    }
    const r = await ride(id);
    const slow: string[] = [];
    let slowStart = -1;
    for (let i = 0; i < r.trace.length; i++) {
      const p = r.trace[i]!;
      const isSlow = p.t > 4 && p.speedMs * 3.6 < SLOW_KMH;
      if (isSlow && slowStart < 0) slowStart = i;
      if ((!isSlow || i === r.trace.length - 1) && slowStart >= 0) {
        const a = r.trace[slowStart]!;
        if (p.t - a.t >= SLOW_SEC) {
          const vmin = Math.min(...r.trace.slice(slowStart, i + 1).map((q) => q.speedMs * 3.6));
          slow.push(
            `t ${a.t.toFixed(0)}–${p.t.toFixed(0)} s, s ${a.s.toFixed(0)}–${p.s.toFixed(0)} m (min ${vmin.toFixed(0)} km/h)`,
          );
        }
        slowStart = -1;
      }
    }
    const avg = r.trace.length
      ? (r.trace.reduce((a, p) => a + p.speedMs, 0) / r.trace.length) * 3.6
      : 0;
    const length = S[S.length - 1]!.s;
    const drop = S[0]!.y - S[S.length - 1]!.y;
    const meanDeg = (Math.atan(drop / length) * 180) / Math.PI;
    console.log(
      `\n== ${id}  ${length.toFixed(0)} m  drop ${drop.toFixed(0)} m (mean ${meanDeg.toFixed(1)}°)  ${r.finished ? r.timeSec.toFixed(1) + ' s' : 'DNF'}  falls ${r.falls}  avg ${avg.toFixed(0)} km/h`,
    );
    console.log(`   flats <${FLAT_DEG}°: ${flats.length ? flats.join('; ') : 'none'}`);
    console.log(
      `   slow <${SLOW_KMH} km/h ≥${SLOW_SEC}s: ${slow.length ? slow.join('; ') : 'none'}`,
    );
  }
}
