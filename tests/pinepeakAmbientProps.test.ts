import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  bakePinePeakTerrain,
  type PinePeakTerrain,
} from '../src/simulation/mountain/pinepeak/pinepeakTerrain';
import { buildPinePeakMountain } from '../src/simulation/mountain/pinepeak/pinepeakMountain';
import {
  LIFTS,
  STATION_PAD_BOUNDS,
  liftStationFrame,
  padSignedDistance,
  worldToStation,
} from '../src/simulation/mountain/pinepeak/pinepeakLayout';
import {
  AMBIENT_BOX,
  AMBIENT_KINDS,
  AMBIENT_RADIUS,
  ambientScale,
  AMBIENT_SPOTS,
  AMBIENT_WILDLIFE,
  ambientBaseY,
  ambientMatrix,
  ambientKeepOuts,
  type AmbientSpot,
} from '../src/render/mountain/pinepeak/pinepeakAmbientProps';
import { buildAmbientProps } from '../src/render/mountain/pinepeak/pinepeakAmbientProps';
import { chimneyTops } from '../src/render/mountain/pinepeak/pinepeakAmbience';
import { plazaLampPositions } from '../src/render/mountain/pinepeak/pinepeakVillage';
import { BOARD_RACKS } from '../src/render/mountain/pinepeak/pinepeakBoardRacks';
import { SNOWCATS, SNOWCAT_BOX } from '../src/render/mountain/pinepeak/pinepeakSnowcats';
import { placePinePeakScenery } from '../src/render/mountain/pinepeak/pinepeakWorld';
import { liftClearance } from '../src/render/mountain/placement';

/**
 * The ambient props are hand-placed set dressing, so every spot is asserted
 * against the terrain, the pistes, the lifts, the station pads, the buildings
 * and the other props rather than eyeballed.
 */

let terrain: PinePeakTerrain | null = null;
const baked = (): PinePeakTerrain => (terrain ??= bakePinePeakTerrain());
// The scenery bake is the slow part: share one mountain and one placement.
let built: ReturnType<typeof buildPinePeakMountain> | null = null;
const mountainOf = (): ReturnType<typeof buildPinePeakMountain> =>
  (built ??= buildPinePeakMountain(baked()));
let placed: ReturnType<typeof placePinePeakScenery> | null = null;
const sceneryOf = (): ReturnType<typeof placePinePeakScenery> =>
  (placed ??= placePinePeakScenery(mountainOf()));
/** Generous: the placement bake competes with the rest of the suite. */
const SLOW_MS = 60_000;
const radiusOf = (spot: AmbientSpot): number => AMBIENT_RADIUS[spot.kind] * ambientScale(spot);
const label = (spot: AmbientSpot): string => `${spot.kind} at ${spot.x},${spot.z}`;
const solid = AMBIENT_SPOTS.filter((s) => AMBIENT_BOX[s.kind]);
const wildlife = AMBIENT_SPOTS.filter((s) => AMBIENT_WILDLIFE.includes(s.kind));

/** Distance from a point to an oriented rectangle (0 inside). */
function rectDistance(
  b: { x: number; z: number; width: number; depth: number; yaw: number },
  x: number,
  z: number,
): number {
  const dx = x - b.x;
  const dz = z - b.z;
  const lx = dx * Math.cos(b.yaw) - dz * Math.sin(b.yaw);
  const lz = dx * Math.sin(b.yaw) + dz * Math.cos(b.yaw);
  const ex = Math.max(Math.abs(lx) - b.width / 2, 0);
  const ez = Math.max(Math.abs(lz) - b.depth / 2, 0);
  return Math.hypot(ex, ez);
}

/** Nearest piste corridor edge (m, negative inside a corridor). */
function pisteGap(x: number, z: number): { gap: number; id: string } {
  let best = { gap: Infinity, id: '' };
  for (const profile of baked().pisteProfiles) {
    for (const p of profile.samples) {
      const gap = Math.hypot(p.x - x, p.z - z) - profile.halfWidth;
      if (gap < best.gap) best = { gap, id: profile.id };
    }
  }
  return best;
}

describe('PinePeak ambient props', { timeout: SLOW_MS }, () => {
  it('a modest, varied set: every kind appears and the total stays small', () => {
    expect(AMBIENT_SPOTS.length).toBeGreaterThan(20);
    expect(AMBIENT_SPOTS.length).toBeLessThan(60);
    for (const kind of AMBIENT_KINDS) {
      expect(
        AMBIENT_SPOTS.some((s) => s.kind === kind),
        kind,
      ).toBe(true);
    }
    // Rare wildlife: a few of each, never a crowd.
    expect(wildlife.filter((s) => s.kind === 'fox').length).toBeLessThanOrEqual(8);
    expect(wildlife.filter((s) => s.kind === 'ibex').length).toBeLessThanOrEqual(8);
  });

  it('no prop stands in or beside a piste corridor', () => {
    for (const spot of AMBIENT_SPOTS) {
      const { gap, id } = pisteGap(spot.x, spot.z);
      // Nets and park features hug the corridor edge: keep clear of them too.
      expect(gap, `${label(spot)} vs ${id}`).toBeGreaterThan(radiusOf(spot) + 4);
    }
  });

  it('no prop sits on a lift line, a lift pad or a lift tower', () => {
    const clearance = liftClearance(mountainOf().definition);
    for (const spot of AMBIENT_SPOTS) {
      expect(clearance(spot.x, spot.z), label(spot)).toBeGreaterThan(radiusOf(spot) + 6);
      for (const lift of LIFTS) {
        for (const isTop of [false, true]) {
          const f = liftStationFrame(lift, isTop);
          const local = worldToStation(f, spot.x, spot.z);
          const pad = STATION_PAD_BOUNDS[isTop ? 'top' : 'base'];
          expect(
            padSignedDistance(pad, local.x, local.y),
            `${label(spot)} vs ${lift.id} ${isTop ? 'top' : 'base'} pad`,
          ).toBeGreaterThan(radiusOf(spot) + 0.5);
        }
      }
    }
  });

  it('no prop overlaps a building, a rack, a snowcat, a lamp or another prop', () => {
    const { buildings } = sceneryOf();
    const lamps = plazaLampPositions();
    for (const spot of AMBIENT_SPOTS) {
      const r = radiusOf(spot);
      for (const b of buildings) {
        expect(rectDistance(b, spot.x, spot.z), `${label(spot)} vs a building`).toBeGreaterThan(
          r + 1,
        );
      }
      for (const rack of BOARD_RACKS) {
        expect(
          Math.hypot(rack.x - spot.x, rack.z - spot.z),
          `${label(spot)} vs a rack`,
        ).toBeGreaterThan(r + 2.5);
      }
      for (const cat of SNOWCATS) {
        expect(
          Math.hypot(cat.x - spot.x, cat.z - spot.z),
          `${label(spot)} vs a cat`,
        ).toBeGreaterThan(r + Math.hypot(SNOWCAT_BOX.width, SNOWCAT_BOX.depth) / 2);
      }
      for (const lamp of lamps) {
        expect(
          Math.hypot(lamp.x - spot.x, lamp.z - spot.z),
          `${label(spot)} vs a lamp`,
        ).toBeGreaterThan(r + 0.4);
      }
      for (const other of AMBIENT_SPOTS) {
        if (other === spot) continue;
        expect(
          Math.hypot(other.x - spot.x, other.z - spot.z),
          `${label(spot)} vs ${label(other)}`,
        ).toBeGreaterThan(r + radiusOf(other) + 0.3);
      }
    }
  });

  it('trees and boulders keep clear of every prop', () => {
    const { trees, rocks } = sceneryOf();
    const keep = ambientKeepOuts();
    for (const k of keep) {
      for (const t of trees.core) {
        expect(Math.hypot(t.x - k.x, t.z - k.z), `tree near ${k.x},${k.z}`).toBeGreaterThan(
          k.radius - 1.5,
        );
      }
      for (const rock of rocks) {
        expect(Math.hypot(rock.x - k.x, rock.z - k.z), `rock near ${k.x},${k.z}`).toBeGreaterThan(
          k.radius - 1.5,
        );
      }
    }
  });

  it('solid props stand on even ground; the rest lie on the slope', () => {
    for (const spot of solid) {
      const r = AMBIENT_RADIUS[spot.kind] * ambientScale(spot);
      const ring = [
        baked().heightAt(spot.x, spot.z),
        baked().heightAt(spot.x + r, spot.z),
        baked().heightAt(spot.x - r, spot.z),
        baked().heightAt(spot.x, spot.z + r),
        baked().heightAt(spot.x, spot.z - r),
      ];
      expect(
        Math.max(...ring) - Math.min(...ring),
        `${label(spot)} is not on even ground`,
      ).toBeLessThan(0.6);
      // Seated on (a hair under) the lowest ground of its footprint.
      expect(ambientBaseY(spot, baked().heightAt), label(spot)).toBeLessThan(
        Math.min(...ring) + 0.15,
      );
    }
  });

  it('animals and toboggans stay within a hand of the snow at their extremities', () => {
    for (const spot of AMBIENT_SPOTS.filter((s) => s.kind === 'toboggan' || wildlife.includes(s))) {
      const m = ambientMatrix(spot, baked().heightAt);
      const r = radiusOf(spot);
      for (const [dx, dz] of [
        [r, 0],
        [-r, 0],
        [0, r],
        [0, -r],
      ] as const) {
        const p = new THREE.Vector3(dx, 0, dz).applyMatrix4(m);
        const gap = p.y - baked().heightAt(p.x, p.z);
        expect(Math.abs(gap), `${label(spot)}`).toBeLessThan(0.75);
      }
    }
  });

  it('wildlife is visible from a piste: near enough to see, far enough to be shy', () => {
    for (const spot of wildlife) {
      const { gap, id } = pisteGap(spot.x, spot.z);
      expect(gap, `${label(spot)} vs ${id}`).toBeLessThan(85);
    }
  });

  it('no prop stands on the lake', () => {
    for (const spot of AMBIENT_SPOTS) {
      expect(baked().heightAt(spot.x, spot.z), label(spot)).toBeGreaterThan(1);
    }
  });

  it('bakes into a handful of draw calls and wakes the wildlife only up close', () => {
    // Stand-in templates: the real ones need the GLB, this is about the wiring.
    const templates: Partial<Record<(typeof AMBIENT_KINDS)[number], THREE.BufferGeometry>> = {};
    for (const kind of AMBIENT_KINDS) {
      const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
      g.deleteAttribute('uv');
      g.setAttribute(
        'color',
        new THREE.BufferAttribute(new Float32Array(g.attributes.position!.count * 3), 3),
      );
      templates[kind] = g;
    }
    const visuals = buildAmbientProps(templates, baked().heightAt);
    // One mesh per zone plus one instanced mesh per animal kind.
    expect(visuals.group.children.length).toBeLessThanOrEqual(12);
    const fox = visuals.group.getObjectByName('ambient-fox') as THREE.InstancedMesh;
    const spot = wildlife.find((w) => w.kind === 'fox')!;
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(spot.x + 30, baked().heightAt(spot.x, spot.z) + 2, spot.z);
    visuals.update(camera, 10);
    expect(fox.visible).toBe(true);
    const first = new THREE.Matrix4();
    fox.getMatrixAt(0, first);
    visuals.update(camera, 14.3);
    const later = new THREE.Matrix4();
    fox.getMatrixAt(0, later);
    expect(later.equals(first), 'the fox idles').toBe(false);
    // Far away: nothing drawn at all.
    camera.position.set(0, 3000, 0);
    visuals.update(camera, 20);
    expect(fox.visible).toBe(false);
    for (const child of visuals.group.children) {
      if (child.name.startsWith('ambient-village')) expect(child.visible).toBe(false);
    }
    visuals.dispose();
  });

  it('chimney smoke rises from the chalet roofs', () => {
    const { village } = sceneryOf();
    const tops = chimneyTops(village);
    expect(tops.length).toBeGreaterThan(20);
    for (const top of tops) {
      const owner = village.find(
        (b) =>
          Math.hypot(b.spec.x - top.x, b.spec.z - top.z) <
          Math.hypot(b.spec.width, b.spec.depth) / 2,
      );
      expect(
        owner,
        `chimney at ${top.x.toFixed(0)},${top.z.toFixed(0)} belongs to a building`,
      ).toBeDefined();
      expect(top.y - owner!.baseY, 'above the eaves, below the sky').toBeGreaterThan(5);
      expect(top.y - owner!.baseY).toBeLessThan(30);
    }
  });
});
