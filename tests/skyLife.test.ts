import { describe, expect, it } from 'vitest';
import { buildCloudLayout } from '../src/render/DriftClouds';
import { BIRD_VERTS, buildBirdGeometry, planFlocks } from '../src/render/Birds';
import { snowSeeds } from '../src/render/Snowfall';

/**
 * The sky life (clouds, birds, snowfall) is presentation-only and animated in
 * shaders, so what can be pinned headless is the static data the shaders read:
 * determinism, finite values and the draw-call-shaped layout of each buffer.
 */

describe('drift clouds', () => {
  it('builds one merged, deterministic, finite non-indexed mesh', () => {
    const a = buildCloudLayout(6, 800, 0, 0).geometry;
    const b = buildCloudLayout(6, 800, 0, 0).geometry;
    const pos = a.getAttribute('position');
    expect(a.index).toBeNull();
    expect(pos.count % 3).toBe(0);
    expect(pos.count).toBeGreaterThan(6 * 5 * 20);
    expect(Array.from(pos.array)).toEqual(Array.from(b.getAttribute('position').array));
    for (const v of pos.array) expect(Number.isFinite(v)).toBe(true);
    for (const v of a.getAttribute('normal').array) expect(Number.isFinite(v)).toBe(true);
  });

  it('keeps every cloud above the base altitude and rigid around its centre', () => {
    const geo = buildCloudLayout(6, 800, 0, 0).geometry;
    const pos = geo.getAttribute('position');
    const centre = geo.getAttribute('aCenter');
    for (let i = 0; i < pos.count; i++) {
      expect(centre.getY(i)).toBeGreaterThanOrEqual(800);
      // puffs stay within a few hundred metres of their cloud centre
      expect(Math.hypot(pos.getX(i) - centre.getX(i), pos.getZ(i) - centre.getZ(i))).toBeLessThan(
        600,
      );
    }
  });
});

describe('birds', () => {
  const flat = (): number => 100;
  it('lays out BIRD_VERTS vertices per bird, all flocks above the floor altitude', () => {
    const flocks = planFlocks(
      [
        { x: 0, z: 0 },
        { x: 100, z: -400 },
        { x: -50, z: -900 },
      ],
      flat,
      700,
    );
    expect(flocks).toHaveLength(3);
    for (const f of flocks) expect(f.cy).toBeGreaterThanOrEqual(700);
    const geo = buildBirdGeometry(flocks);
    const birds = flocks.reduce((n, f) => n + f.birds, 0);
    expect(geo.getAttribute('position').count).toBe(birds * BIRD_VERTS);
    expect(geo.getAttribute('aBird').count).toBe(birds * BIRD_VERTS);
    for (const v of geo.getAttribute('aFlock').array) expect(Number.isFinite(v)).toBe(true);
  });
});

describe('snowfall', () => {
  it('seeds are deterministic and inside [0, 1)', () => {
    const a = snowSeeds(64);
    const b = snowSeeds(64);
    expect(Array.from(a)).toEqual(Array.from(b));
    for (const v of a) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
