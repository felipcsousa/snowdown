import { describe, expect, it } from 'vitest';
import {
  bakePinePeakTerrain,
  sampleCurve,
  type PinePeakTerrain,
} from '../src/simulation/mountain/pinepeak/pinepeakTerrain';
import { buildPinePeakMountain } from '../src/simulation/mountain/pinepeak/pinepeakMountain';
import { placePinePeakScenery } from '../src/render/mountain/pinepeak/pinepeakWorld';
import { PISTES, CORE_BOUNDS, SUMMIT_Y } from '../src/simulation/mountain/pinepeak/pinepeakLayout';

/**
 * PinePeak terrain invariants: groomed pistes always descend, never launch
 * a rider at speed (convex-crest cap), stay flat across, and the playable
 * core is walled in. Lifts clear the ground everywhere between stations.
 */

let terrain: PinePeakTerrain | null = null;
const baked = (): PinePeakTerrain => (terrain ??= bakePinePeakTerrain());

describe('PinePeak terrain', () => {
  it('every piste descends monotonically between its anchors', () => {
    for (const profile of baked().pisteProfiles) {
      const s = profile.samples;
      for (let i = 1; i < s.length; i++) expect(s[i]!.y).toBeLessThanOrEqual(s[i - 1]!.y + 1e-6);
    }
  });

  it('no groomed crest launches a rider at 72 km/h', () => {
    const t = baked();
    const v = 20;
    for (const profile of t.pisteProfiles) {
      const pts = sampleCurve(
        profile.samples.map((p) => ({ x: p.x, z: p.z })),
        2,
      );
      const h = pts.map((p) => t.heightAt(p.x, p.z));
      const W = 4;
      // The first 30 m leave a pad at walking pace (no launch risk there).
      for (let i = Math.max(W, 15); i < h.length - W; i++) {
        const g1 = (h[i]! - h[i - W]!) / (2 * W);
        const g2 = (h[i + W]! - h[i]!) / (2 * W);
        const launch = (((g1 - g2) / (2 * W)) * v * v) / 9.81;
        expect(launch, `${profile.id} at ${i * 2} m`).toBeLessThan(0.95);
      }
    }
  });

  it('pistes are flat across the groomed width', () => {
    const t = baked();
    for (const profile of t.pisteProfiles) {
      const s = profile.samples;
      const total = s[s.length - 1]!.s;
      for (let i = 2; i < s.length - 2; i += 3) {
        const p = s[i]!;
        // Both ends blend into pads (flat, but their falloff tilts the
        // corridor edges).
        if (p.s < 30 || p.s > total - 40) continue;
        const tx = s[i + 1]!.x - s[i - 1]!.x;
        const tz = s[i + 1]!.z - s[i - 1]!.z;
        const l = Math.hypot(tx, tz);
        const o = profile.halfWidth * 0.7;
        const a = t.heightAt(p.x + (-tz / l) * o, p.z + (tx / l) * o);
        const b = t.heightAt(p.x - (-tz / l) * o, p.z - (tx / l) * o);
        const crossDeg = (Math.atan(Math.abs(a - b) / (2 * o)) * 180) / Math.PI;
        expect(crossDeg, `${profile.id} s=${p.s.toFixed(0)}`).toBeLessThan(6);
      }
    }
  });

  it('the core is walled in: every reachable edge rises out of the resort', () => {
    const t = baked();
    // An edge is safe when the ground climbs into it, or when it sits above
    // the summit plaza (only reachable by climbing — riders can't).
    const safe = (edge: number, inner: number): boolean => edge > inner - 1 || edge > SUMMIT_Y + 40;
    for (let x = CORE_BOUNDS.minX + 10; x < CORE_BOUNDS.maxX; x += 25) {
      const s = t.heightAt(x, CORE_BOUNDS.minZ + 5);
      expect(safe(s, t.heightAt(x, CORE_BOUNDS.minZ + 70)), `south x=${x}`).toBe(true);
      const n = t.heightAt(x, CORE_BOUNDS.maxZ - 5);
      expect(safe(n, t.heightAt(x, CORE_BOUNDS.maxZ - 70)), `north x=${x}`).toBe(true);
    }
    for (let z = CORE_BOUNDS.minZ + 10; z < CORE_BOUNDS.maxZ; z += 25) {
      const w = t.heightAt(CORE_BOUNDS.minX + 5, z);
      expect(safe(w, t.heightAt(CORE_BOUNDS.minX + 70, z)), `west z=${z}`).toBe(true);
      const e = t.heightAt(CORE_BOUNDS.maxX - 5, z);
      expect(safe(e, t.heightAt(CORE_BOUNDS.maxX - 70, z)), `east z=${z}`).toBe(true);
    }
  });

  it('chairs clear the snow between the stations', () => {
    const { definition } = buildPinePeakMountain(baked());
    expect(definition.pistes.map((p) => p.id).sort()).toEqual(PISTES.map((p) => p.id).sort());
    for (const lift of definition.lifts) {
      for (let i = 3; i < lift.path.length - 3; i++) {
        const p = lift.path[i]!;
        const seat = p.y - lift.seatDropM;
        expect(seat - baked().heightAt(p.x, p.z), `${lift.id} #${i}`).toBeGreaterThan(3);
      }
    }
  });

  it('no building stands in a piste corridor', () => {
    const mountain = buildPinePeakMountain(baked());
    const { buildings } = placePinePeakScenery(mountain);
    expect(buildings.length).toBeGreaterThan(40);
    for (const b of buildings) {
      const r = Math.hypot(b.width, b.depth) / 2;
      for (const profile of baked().pisteProfiles) {
        for (const p of profile.samples) {
          const d = Math.hypot(p.x - b.x, p.z - b.z);
          expect(
            d,
            `building at ${b.x.toFixed(0)},${b.z.toFixed(0)} vs ${profile.id}`,
          ).toBeGreaterThan(profile.halfWidth + r);
        }
      }
    }
  });
});

describe('berms', () => {
  it('a bend raises its OUTSIDE edge; straights stay flat across', async () => {
    const { bermSlopes } = await import('../src/simulation/mountain/pinepeak/pinepeakTerrain');
    // Heading +z, then bending toward +x = the rider's LEFT (right = −x).
    const pts = [];
    for (let i = 0; i < 40; i++) pts.push({ x: 0, z: i * 4 });
    for (let i = 1; i <= 40; i++) {
      const a = (i / 40) * (Math.PI / 2);
      pts.push({ x: 40 - 40 * Math.cos(a), z: 156 + 40 * Math.sin(a) });
    }
    const bank = bermSlopes(pts);
    expect(Math.abs(bank[10]!)).toBeLessThan(0.01); // straight
    // left bend: bank < 0 → height += bank × lateral is > 0 on the right
    // (negative lateral) — the outside of the turn.
    expect(bank[60]!).toBeLessThan(-0.05);
  });
});
