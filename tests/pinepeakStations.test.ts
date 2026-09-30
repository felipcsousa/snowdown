import { describe, expect, it } from 'vitest';
import {
  bakePinePeakTerrain,
  type PinePeakTerrain,
} from '../src/simulation/mountain/pinepeak/pinepeakTerrain';
import { buildPinePeakMountain } from '../src/simulation/mountain/pinepeak/pinepeakMountain';
import {
  LIFTS,
  STATION_PAD_BOUNDS,
  liftStationCentres,
  liftStationFrame,
  padSignedDistance,
  stationToWorld,
  worldToStation,
} from '../src/simulation/mountain/pinepeak/pinepeakLayout';
import {
  STATION_CABLE_Z_M,
  STATION_LIFT_M,
  STATION_LOAD_AHEAD_M,
  stationSolidBoxes,
  stationLaneSide,
  liftStationPlacements,
  stationPoint,
} from '../src/render/mountain/pinepeak/pinepeakStations';
import { CABLE_GAP_M } from '../src/render/mountain/pinepeak/pinepeakLifts';
import { BOARD_RACKS } from '../src/render/mountain/pinepeak/pinepeakBoardRacks';

/**
 * The lift terminals are placed from the lift definition: hub at the rope's
 * height, nose at the loading point, pad flat under the apron. These tests pin
 * the contract between the Blender template, the terrain bake and the sim.
 */

let terrain: PinePeakTerrain | null = null;
const baked = (): PinePeakTerrain => (terrain ??= bakePinePeakTerrain());
const lifts = () => buildPinePeakMountain(baked()).definition.lifts;

describe('PinePeak lift stations', () => {
  it('the nose points at the loading point, 12 m past the hub', () => {
    for (const lift of lifts()) {
      for (const st of liftStationPlacements(lift, CABLE_GAP_M)) {
        // Template −Z after faceYaw.
        const fx = -Math.sin(st.faceYaw);
        const fz = -Math.cos(st.faceYaw);
        const dx = st.loading.x - st.hub.x;
        const dz = st.loading.z - st.hub.z;
        const along = dx * fx + dz * fz;
        const across = -dx * fz + dz * fx;
        const where = `${lift.id} ${st.isTop ? 'top' : 'bottom'}`;
        expect(along, where).toBeCloseTo(STATION_LOAD_AHEAD_M, 6);
        // The loading point is on the up rope, half a gap off the hub.
        expect(Math.abs(across), where).toBeCloseTo(CABLE_GAP_M / 2, 6);
      }
    }
  });

  it('the hub is at the rope height and the slab sits on the ground under it', () => {
    for (const lift of lifts()) {
      for (const st of liftStationPlacements(lift, CABLE_GAP_M)) {
        const where = `${lift.id} ${st.isTop ? 'top' : 'bottom'}`;
        expect(st.hub.y, where).toBe(st.loading.y);
        expect(st.root.y + STATION_CABLE_Z_M - STATION_LIFT_M, where).toBeCloseTo(st.hub.y, 6);
        // Rope = ground + 1 + seatDropM (2.8): the authored cable height.
        const ground = baked().heightAt(st.loading.x, st.loading.z);
        expect(st.loading.y - ground, where).toBeCloseTo(STATION_CABLE_Z_M, 1);
      }
    }
  });

  it('the terrain bake and the placement agree on the footprint centre', () => {
    for (const lift of LIFTS) {
      const centres = liftStationCentres(lift);
      const def = lifts().find((l) => l.id === lift.id)!;
      const [bottom, top] = liftStationPlacements(def, CABLE_GAP_M);
      expect(bottom!.root.x).toBeCloseTo(centres.bottom.x, 6);
      expect(bottom!.root.z).toBeCloseTo(centres.bottom.z, 6);
      expect(top!.root.x).toBeCloseTo(centres.top.x, 6);
      expect(top!.root.z).toBeCloseTo(centres.top.z, 6);
    }
  });

  it('the pad lies on flat ground: nothing floats, nothing is buried', () => {
    for (const lift of lifts()) {
      for (const st of liftStationPlacements(lift, CABLE_GAP_M)) {
        const pad = STATION_PAD_BOUNDS[st.isTop ? 'top' : 'base'];
        let worst = 0;
        for (let ax = -1; ax <= 1; ax += 0.25) {
          for (let ay = -1; ay <= 1; ay += 0.25) {
            const [x, z] = stationPoint(
              st,
              (pad.x0 + pad.x1) / 2 + (ax * (pad.x1 - pad.x0)) / 2,
              (pad.y0 + pad.y1) / 2 + (ay * (pad.y1 - pad.y0)) / 2,
            );
            // Only points inside the rounded rectangle are pad.
            const sd = padSignedDistance(
              pad,
              (pad.x0 + pad.x1) / 2 + (ax * (pad.x1 - pad.x0)) / 2,
              (pad.y0 + pad.y1) / 2 + (ay * (pad.y1 - pad.y0)) / 2,
            );
            if (sd > 0) continue;
            worst = Math.max(worst, Math.abs(baked().heightAt(x, z) - st.root.y));
          }
        }
        // The pad is flat inside its edge, bar the coarse 5 m grid
        // interpolating across it (and the 6 cm the slab rides above it).
        expect(worst, `${lift.id} ${st.isTop ? 'top' : 'bottom'}`).toBeLessThan(0.35);
      }
    }
  });

  it('the layout frame agrees with the placement (mirror included)', () => {
    for (const lift of LIFTS) {
      const def = lifts().find((l) => l.id === lift.id)!;
      const [bottom, top] = liftStationPlacements(def, CABLE_GAP_M);
      for (const [st, isTop] of [
        [bottom!, false],
        [top!, true],
      ] as const) {
        const frame = liftStationFrame(lift, isTop);
        for (const [bx, by] of [
          [0, 0],
          [3.1, -4.7],
          [-8, 9],
        ] as const) {
          const [x, z] = stationPoint(st, bx, by);
          const w = stationToWorld(frame, bx, by);
          expect(w.x).toBeCloseTo(x, 6);
          expect(w.z).toBeCloseTo(z, 6);
        }
      }
    }
  });

  it('the up rope is on the documented lane side of each variant', () => {
    for (const lift of lifts()) {
      const [bottom, top] = liftStationPlacements(lift, CABLE_GAP_M);
      const a = lift.path[0]!;
      const b = lift.path[lift.path.length - 1]!;
      // Loading point (bottom) / unloading point (top) = the path's ends.
      for (const [st, p] of [
        [bottom!, a],
        [top!, b],
      ] as const) {
        const lane = stationLaneSide(st.isTop) * 2.6;
        const [x, z] = stationPoint(st, lane, 7.7);
        expect(
          Math.hypot(x - p.x, z - p.z),
          `${lift.id} ${st.isTop ? 'top' : 'bottom'}`,
        ).toBeLessThan(1e-6);
      }
    }
  });

  it('no solid stands in the loading lanes or the wheel swept area', () => {
    // Chairs occupy |x| in 1.45..3.75 around the cables (x = ±2.6) and, round
    // the hub, r 1.3..3.9. Only the roof (above 5.5 m) is over them.
    for (const isTop of [false, true]) {
      const boxes = stationSolidBoxes(isTop);
      for (const [x, y, w, l, h] of boxes.slice(0, -1)) {
        const laneClear = Math.abs(x) - w / 2 >= 3.75 || Math.abs(x) + w / 2 <= 1.45;
        // Solids are at least this far from the hub: no chair sweeps them.
        const hubY = -4.3;
        const nearestX = Math.max(Math.abs(x) - w / 2, 0);
        const nearestY = Math.max(Math.abs(y - hubY) - l / 2, 0);
        const annulusClear = Math.hypot(nearestX, nearestY) >= 3.9;
        const beyondLane = y - l / 2 > 10;
        expect(
          laneClear || beyondLane || annulusClear,
          `${isTop ? 'top' : 'base'} solid at ${x},${y} ${w}x${l}x${h}`,
        ).toBe(true);
      }
    }
  });

  it('no board rack stands on a station pad', () => {
    for (const lift of LIFTS) {
      for (const isTop of [false, true]) {
        const frame = liftStationFrame(lift, isTop);
        const pad = STATION_PAD_BOUNDS[isTop ? 'top' : 'base'];
        for (const rack of BOARD_RACKS) {
          const local = worldToStation(frame, rack.x, rack.z);
          expect(
            padSignedDistance(pad, local.x, local.y),
            `rack at ${rack.x},${rack.z} vs ${lift.id}`,
          ).toBeGreaterThan(1.5);
        }
      }
    }
  });
});
