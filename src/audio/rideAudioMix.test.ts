import { describe, expect, it } from 'vitest';
import {
  EdgeChangeDetector,
  crowdProximity,
  detectPop,
  iceField,
  nearestTowerDistance,
  rideAudioMix,
  surfaceMix,
  type AudioEventState,
  type RideAudioInput,
} from './rideAudioMix';

const PACKED = { powder: 0, packed: 1, ice: 0 };
const POWDER = { powder: 1, packed: 0, ice: 0 };
const ICE = { powder: 0, packed: 0, ice: 1 };

const base: RideAudioInput = {
  riding: true,
  grounded: true,
  onLift: false,
  onFoot: false,
  speedMs: 14,
  edgeAngleDeg: 0,
  edgePressure: 0.5,
  skidRatio: 0,
  brake: 0,
  tuck: 0,
  roughness: 0,
  travelSign: 1,
  surface: PACKED,
  crowd: 0,
};

describe('rideAudioMix — the edge', () => {
  it('a deeper edge carves louder and higher', () => {
    const flat = rideAudioMix(base);
    const deep = rideAudioMix({ ...base, edgeAngleDeg: 40, edgePressure: 1 });
    expect(deep.carveGain).toBeGreaterThan(flat.carveGain * 2);
    expect(deep.carveHz).toBeGreaterThan(flat.carveHz);
  });

  it('a clean carve and a skid are different sounds, not one sound louder', () => {
    const carve = rideAudioMix({ ...base, edgeAngleDeg: 30, edgePressure: 0.9 });
    const skid = rideAudioMix({ ...base, edgeAngleDeg: 30, skidRatio: 1 });
    expect(carve.carveGain).toBeGreaterThan(0.15);
    expect(carve.scrapeGain).toBe(0);
    expect(skid.carveGain).toBe(0);
    expect(skid.scrapeGain).toBeGreaterThan(0.3);
    expect(skid.scrapeHz).toBeLessThan(carve.carveHz / 2);
    expect(rideAudioMix({ ...base, brake: 1 }).scrapeGain).toBeGreaterThan(0.3);
  });

  it('toe and heel edges are distinct, and the loaded rail is panned to its side', () => {
    const toe = rideAudioMix({ ...base, edgeAngleDeg: 30 });
    const heel = rideAudioMix({ ...base, edgeAngleDeg: -30 });
    expect(toe.carveHz).toBeGreaterThan(heel.carveHz * 1.1);
    expect(toe.edgePan).toBeGreaterThan(0.25);
    expect(heel.edgePan).toBeLessThan(-0.25);
    // riding tail-first the rails swap sides for the ear
    expect(rideAudioMix({ ...base, edgeAngleDeg: 30, travelSign: -1 }).edgePan).toBeLessThan(-0.25);
  });

  it('silent board in the air, on a lift, walking and at a standstill', () => {
    for (const s of [{ grounded: false }, { riding: false }, { speedMs: 0 }]) {
      const t = rideAudioMix({ ...base, edgeAngleDeg: 30, brake: 1, ...s });
      expect(t.carveGain + t.scrapeGain + t.glideGain + t.powderGain).toBe(0);
    }
  });

  it('chatter speeds up with speed and deepens on rough snow', () => {
    expect(rideAudioMix({ ...base, speedMs: 20 }).chatterHz).toBeGreaterThan(
      rideAudioMix({ ...base, speedMs: 4 }).chatterHz,
    );
    expect(rideAudioMix({ ...base, roughness: 1 }).chatterDepth).toBeGreaterThan(
      rideAudioMix(base).chatterDepth + 0.2,
    );
    expect(rideAudioMix({ ...base, roughness: 1 }).glideRattle).toBeGreaterThan(0.3);
  });
});

describe('rideAudioMix — surfaces', () => {
  const carve = { ...base, edgeAngleDeg: 30, edgePressure: 0.8 };

  it('powder muffles the edge and adds the deep whoosh', () => {
    const packed = rideAudioMix(carve);
    const powder = rideAudioMix({ ...carve, surface: POWDER });
    expect(powder.carveGain).toBeLessThan(packed.carveGain * 0.6);
    expect(powder.carveHz).toBeLessThan(packed.carveHz * 0.6);
    expect(powder.powderGain).toBeGreaterThan(0.1);
    expect(packed.powderGain).toBe(0);
  });

  it('ice rings under a clean edge and scrapes harsh and high', () => {
    const packed = rideAudioMix(carve);
    const ice = rideAudioMix({ ...carve, surface: ICE });
    expect(ice.iceRingGain).toBeGreaterThan(0.02);
    expect(packed.iceRingGain).toBe(0);
    expect(ice.carveQ).toBeGreaterThan(packed.carveQ * 2);
    const iceSkid = rideAudioMix({ ...carve, skidRatio: 1, surface: ICE });
    const packedSkid = rideAudioMix({ ...carve, skidRatio: 1 });
    expect(iceSkid.scrapeHz).toBeGreaterThan(packedSkid.scrapeHz * 1.8);
    expect(iceSkid.chatterDepth).toBeGreaterThan(packedSkid.chatterDepth);
  });

  it('off-piste is powder; steep icy patches on piste turn to ice', () => {
    expect(surfaceMix(true, 30, 1)).toEqual(POWDER);
    expect(surfaceMix(false, 5, 0)).toEqual(PACKED);
    const steep = surfaceMix(false, 32, 1);
    expect(steep.ice).toBeGreaterThan(0.9);
    expect(surfaceMix(false, 8, 1).ice).toBeLessThan(steep.ice / 2);
    for (const m of [steep, surfaceMix(false, 20, 0.5)]) {
      expect(m.powder + m.packed + m.ice).toBeCloseTo(1, 9);
    }
  });

  it('the ice field comes in patches, deterministically', () => {
    let icy = 0;
    const n = 2000;
    for (let i = 0; i < n; i++) {
      const v = iceField((i % 50) * 13.7, Math.floor(i / 50) * 13.7);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      if (v > 0.5) icy++;
    }
    expect(icy / n).toBeGreaterThan(0.05);
    expect(icy / n).toBeLessThan(0.5);
    expect(iceField(123.4, -56.7)).toBe(iceField(123.4, -56.7));
  });
});

describe('rideAudioMix — wind, body and world', () => {
  it('tuck changes the wind profile: less buffeting, a higher, narrower whistle', () => {
    const up = rideAudioMix({ ...base, speedMs: 22 });
    const tuck = rideAudioMix({ ...base, speedMs: 22, tuck: 1 });
    expect(tuck.windLowGain).toBeLessThan(up.windLowGain * 0.6);
    expect(tuck.windHighGain).toBeGreaterThan(up.windHighGain);
    expect(tuck.windHighHz).toBeGreaterThan(up.windHighHz * 1.2);
    expect(tuck.windHighQ).toBeGreaterThan(up.windHighQ * 2);
    expect(tuck.gustDepth).toBeLessThan(up.gustDepth);
    expect(tuck.clothGain).toBeLessThan(up.clothGain * 0.5);
  });

  it('wind grows with speed and is louder in the air', () => {
    const slow = rideAudioMix({ ...base, speedMs: 6 });
    const fast = rideAudioMix({ ...base, speedMs: 25 });
    expect(fast.windLowGain).toBeGreaterThan(slow.windLowGain * 4);
    expect(fast.windLowHz).toBeGreaterThan(slow.windLowHz);
    expect(rideAudioMix({ ...base, speedMs: 20, grounded: false }).windLowGain).toBeGreaterThan(
      rideAudioMix({ ...base, speedMs: 20 }).windLowGain,
    );
  });

  it('the chair hums and the mountain comes forward; walking gets footsteps', () => {
    const lift = rideAudioMix({ ...base, riding: false, onLift: true, speedMs: 5 });
    expect(lift.liftHumGain).toBeGreaterThan(0);
    expect(lift.ambienceGain).toBeGreaterThan(rideAudioMix(base).ambienceGain);
    expect(lift.stepRate).toBe(0);
    const walk = rideAudioMix({ ...base, riding: false, onFoot: true, speedMs: 1.4 });
    expect(walk.stepRate).toBeCloseTo(1.4 / 0.72, 5);
    expect(rideAudioMix({ ...base, riding: false, onFoot: true, speedMs: 0 }).stepRate).toBe(0);
  });

  it('the crowd murmur follows proximity to a base area', () => {
    const spots = [{ x: 0, z: 0, radius: 20 }];
    expect(crowdProximity(5, 5, spots)).toBe(1);
    const mid = crowdProximity(55, 0, spots);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    expect(crowdProximity(500, 0, spots)).toBe(0);
    expect(rideAudioMix({ ...base, crowd: 1 }).crowdGain).toBeGreaterThan(0.1);
  });

  it('lift towers are the interior path vertices', () => {
    const path = [
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 10, z: 100 },
      { x: 0, y: 20, z: 200 },
    ];
    expect(nearestTowerDistance(3, 98, path)).toBeCloseTo(Math.hypot(3, 2), 6);
    expect(nearestTowerDistance(0, 0, path)).toBeCloseTo(100, 6);
  });
});

describe('ride audio events', () => {
  const st = (
    o: Partial<AudioEventState> & { edge?: number; speed?: number } = {},
  ): AudioEventState => ({
    grounded: true,
    velocity: { x: 0, y: 0, z: -(o.speed ?? 14) },
    condition: 'RIDING',
    airtimeSec: 0,
    onFoot: false,
    board: { edgeAngleDeg: o.edge ?? 0, edgePressure: 0.8 },
    ...o,
  });

  it('a pop is leaving the snow going up', () => {
    expect(detectPop(st(), st({ grounded: false, velocity: { x: 0, y: 4, z: -10 } }))).toBe(true);
    expect(detectPop(st(), st({ grounded: false, velocity: { x: 0, y: -1, z: -10 } }))).toBe(false);
  });

  it('edge-to-edge fires once per committed rail change, through a slow sweep', () => {
    const d = new EdgeChangeDetector();
    const fired: number[] = [];
    for (const e of [20, 15, 9, 4, 0, -3, -7, -12, -20, -12, -20])
      fired.push(d.update(st({ edge: e })));
    expect(fired.filter((x) => x > 0)).toHaveLength(1);
    expect(fired[7]).toBeGreaterThan(0.3);
    // slow traverses don't creak
    const slow = new EdgeChangeDetector();
    slow.update(st({ edge: 20, speed: 2 }));
    expect(slow.update(st({ edge: -20, speed: 2 }))).toBe(0);
  });
});

describe('rideAudioMix — jibs (P20)', () => {
  it('on a box the snow goes quiet and the grind takes over, rougher near falling off', () => {
    const snow = rideAudioMix({ ...base, speedMs: 9 });
    const box = rideAudioMix({ ...base, speedMs: 9, onJib: true, jibWobble: 0 });
    const wobbly = rideAudioMix({ ...base, speedMs: 9, onJib: true, jibWobble: 1 });
    expect(snow.grindGain).toBe(0);
    expect(box.grindGain).toBeGreaterThan(0.1);
    expect(box.glideGain + box.carveGain).toBe(0);
    expect(wobbly.grindGain).toBeGreaterThan(box.grindGain);
    expect(wobbly.grindHz).toBeGreaterThan(box.grindHz);
  });
});
