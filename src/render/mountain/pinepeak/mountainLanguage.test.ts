import { describe, expect, it } from 'vitest';
import { buildPinePeakMountain } from '../../../simulation/mountain/pinepeak/pinepeakMountain';
import { PISTES, VILLAGE } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import { kickerStation } from '../../../simulation/mountain/parkGeometry';
import { SIZE_COLOR, placeMountainLanguage, type PropPlacement } from './mountainLanguage';

const mountain = buildPinePeakMountain();
const plan = placeMountainLanguage(mountain);
const kickers = mountain.definition.kickers!;

/** The template's face normal after the placement yaw. */
const facing = (p: PropPlacement) => ({ x: Math.sin(p.yaw), z: Math.cos(p.yaw) });

describe('mountain language — jumps read before you reach them', () => {
  it('every jump has a size sign out on the approach, facing the riders', () => {
    for (const k of kickers) {
      const signs = plan.filter((p) => {
        if (p.kind !== 'sign' || p.face?.kind !== 'kicker') return false;
        const st = kickerStation(k, p.x, p.z);
        return st.along < -30 && st.along > -k.approachM - 5 && Math.abs(st.across) < 20;
      });
      expect(signs, k.id).toHaveLength(1);
      const sign = signs[0]!;
      expect(sign.face).toMatchObject({ kind: 'kicker', size: k.size });
      // Faces uphill: its normal points against the jump's direction.
      const f = facing(sign);
      expect(f.x * k.dirX + f.z * k.dirZ).toBeLessThan(-0.9);
    }
  });

  it('approach flags come in pairs, more for bigger jumps, in the size colour', () => {
    const pairs = { S: 2, M: 3, L: 4 } as const;
    for (const k of kickers) {
      const flags = plan.filter((p) => {
        if (p.kind !== 'flag') return false;
        const st = kickerStation(k, p.x, p.z);
        return st.along < 0 && st.along > -45 && Math.abs(st.across) < k.width;
      });
      expect(flags.length, k.id).toBe(pairs[k.size] * 2);
      for (const f of flags) expect(f.color).toBe(SIZE_COLOR[k.size]);
    }
  });

  it('the rope line keeps to the lane side, never over the jump itself', () => {
    for (const k of kickers) {
      const rope = plan.filter(
        (p) =>
          p.kind === 'fence' &&
          Math.abs(kickerStation(k, p.x, p.z).across) < 25 &&
          kickerStation(k, p.x, p.z).along > -40 &&
          kickerStation(k, p.x, p.z).along < 60,
      );
      expect(rope.length, k.id).toBeGreaterThan(5);
      for (const r of rope)
        expect(Math.abs(kickerStation(k, r.x, r.z).across)).toBeGreaterThan(k.width / 2 + 1);
    }
  });
});

describe('mountain language — pistes, finishes, lifts', () => {
  it('every piste start has a gate, an info board with its numbers, and a timing hut', () => {
    for (const layout of PISTES) {
      const board = plan.find((p) => p.face?.kind === 'start' && p.face.pisteId === layout.id);
      expect(board, layout.id).toBeDefined();
      const face = board!.face as Extract<PropPlacement['face'], { kind: 'start' }>;
      expect(face.name).toBe(layout.name);
      expect(face.lengthM).toBeGreaterThan(500);
      expect(face.dropM).toBeGreaterThan(50);
      expect(face.goldSec).toBe(layout.medals[0]);
      expect(
        plan.some(
          (p) =>
            p.kind === 'startGate' && p.face?.kind === 'startBanner' && p.face.name === layout.name,
        ),
      ).toBe(true);
    }
    expect(plan.filter((p) => p.kind === 'timingHut').length).toBeGreaterThanOrEqual(PISTES.length);
  });

  it('corral banners face into the lane (start chutes and the village finish)', () => {
    const gates = plan.filter((p) => p.kind === 'startGate' && p.face?.kind === 'startBanner');
    const barriers = plan.filter((p) => p.kind === 'barrier');
    expect(barriers.length).toBeGreaterThan(PISTES.length * 6);
    for (const b of barriers) {
      // Lane centre: the nearest start gate, or the finish chute's axis.
      const gate = gates.reduce((best, g) =>
        Math.hypot(g.x - b.x, g.z - b.z) < Math.hypot(best.x - b.x, best.z - b.z) ? g : best,
      );
      const nearGate = Math.hypot(gate.x - b.x, gate.z - b.z) < 20;
      const cx = nearGate ? gate.x : VILLAGE.x;
      const cz = nearGate ? gate.z : b.z;
      const f = facing(b);
      expect(f.x * (cx - b.x) + f.z * (cz - b.z)).toBeGreaterThan(0);
    }
  });

  it('trail markers line every piste, numbered and coloured by difficulty', () => {
    PISTES.forEach((layout, i) => {
      const markers = plan.filter((p) => p.face?.kind === 'marker' && p.face.pisteId === layout.id);
      expect(markers.length, layout.id).toBeGreaterThan(4);
      for (const m of markers)
        expect(m.face).toMatchObject({ number: i + 1, difficulty: layout.difficulty });
    });
  });

  it('every lift gets a boarding and an unloading sign', () => {
    for (const lift of mountain.definition.lifts) {
      const signs = plan.filter((p) => p.face?.kind === 'lift' && p.face.name === lift.name);
      expect(signs.map((s) => (s.face as { action: string }).action).sort()).toEqual([
        'board',
        'unload',
      ]);
    }
  });

  it('there is a terrain park gate and a finish arch', () => {
    expect(plan.some((p) => p.face?.kind === 'park')).toBe(true);
    expect(plan.filter((p) => p.kind === 'finishArch')).toHaveLength(1);
  });

  it('is deterministic', () => {
    expect(placeMountainLanguage(mountain)).toEqual(plan);
  });
});
