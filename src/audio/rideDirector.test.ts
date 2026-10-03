import { describe, expect, it } from 'vitest';
import { createPlayerState, type PlayerState } from '../simulation/state/PlayerState';
import type { TrickLanding } from '../simulation/systems/TrickSystem';
import { boardOnSnow, type RideAudioInput } from './rideAudioMix';
import { RideDirector, cheerSize, trickSize } from './rideDirector';

/** A full TrickLanding fixture; every field overridable per case. */
const landing = (o: Partial<TrickLanding> = {}): TrickLanding => ({
  tick: 0,
  airtimeSec: 0.8,
  spinDeg: 0,
  flipDeg: 0,
  grabSec: 0,
  grab: 'none',
  clean: true,
  perfect: false,
  slideSec: 0,
  grade: 'clean',
  quality: 0.8,
  spinSign: 0,
  switchIn: false,
  amplitudeM: 0,
  distanceM: 0,
  featureId: null,
  kickerSize: null,
  landingZone: 'sweet',
  lipPop: false,
  grabQuality: 0,
  lateRelease: false,
  jibStyle: 'none',
  notes: [],
  ...o,
});

describe('cheerSize — how a landing becomes a crowd reaction', () => {
  it('a big clean spin+grab lands at the ceiling; a solid 360 sits below it', () => {
    // 0.25 base + 720° spin + a held grab: past the 1 ceiling.
    expect(cheerSize(landing({ spinDeg: 720, grabSec: 1 }), 1)).toBe(1);
    const solid = cheerSize(landing({ spinDeg: 360 }), 1);
    expect(solid).toBeGreaterThan(0.5);
    expect(solid).toBeLessThan(1);
  });

  it('a sketchy save and a crash earn silence', () => {
    expect(cheerSize(landing({ grade: 'sketchy', spinDeg: 180 }), 1)).toBe(0);
    expect(cheerSize(landing({ clean: false, grade: 'crash', spinDeg: 720 }), 1)).toBe(0);
    expect(trickSize(landing({ grade: 'sketchy' }))).toBe(0);
  });

  it('scales with proximity — nobody around, no cheer; monotone in between', () => {
    const trick = landing({ spinDeg: 360 });
    expect(cheerSize(trick, 0)).toBe(0);
    let prev = 0;
    for (const p of [0.2, 0.5, 0.8, 1]) {
      const s = cheerSize(trick, p);
      expect(s).toBeGreaterThan(prev);
      prev = s;
    }
  });
});

describe('boardOnSnow — the one gate behind the board layers', () => {
  it.each([
    ['riding in contact with the snow', { riding: true, grounded: true }, true],
    ['airborne', { riding: true, grounded: false }, false],
    ['off the board (chair, walking, fallen)', { riding: false, grounded: true }, false],
    ['sliding a jib box', { riding: true, grounded: true, onJib: true }, false],
  ] as const)('%s', (_name, input, onSnow) => {
    expect(boardOnSnow(input)).toBe(onSnow);
  });

  it('onJib omitted means snow (the mix input leaves it undefined off a box)', () => {
    expect(boardOnSnow({ riding: true, grounded: true })).toBe(true);
  });
});

describe('RideDirector.frame', () => {
  /** The director's audio dependency, typed structurally: a recording stub. */
  class RecordedAudio {
    readonly calls: string[] = [];
    readonly cheers: number[] = [];
    fall(): void {
      this.calls.push('fall');
    }
    pop(): void {
      this.calls.push('pop');
    }
    foliage(_strength: number): void {
      this.calls.push('foliage');
    }
    edgeChange(_intensity01: number): void {
      this.calls.push('edgeChange');
    }
    crunch(): void {
      this.calls.push('crunch');
    }
    jibOn(): void {
      this.calls.push('jibOn');
    }
    liftClunk(): void {
      this.calls.push('liftClunk');
    }
    cheer(strength01: number): void {
      this.cheers.push(strength01);
      this.calls.push('cheer');
    }
    update(_input: RideAudioInput, _dtSec: number, _liftTowerDistM?: number): void {
      this.calls.push('update');
    }
  }

  const world = {
    crowdSpots: [{ x: 0, z: 0, radius: 30 }],
    liftPaths: new Map([['lift-1', [{ x: 0, y: 0, z: 0 }, { x: 0, y: 10, z: 100 }]]]),
    iceField: () => 0,
  };
  const transport = { status: 'RIDING', prevStatus: 'RIDING', liftId: null } as const;
  const extras = {
    input: { brake: 0, tuck: 0, skatePressed: false },
    offPiste: false,
    foliage: [],
    trickLandings: [],
  };
  const rider = createPlayerState({ x: 0, y: 0, z: 0 });
  const far: PlayerState = { ...rider, position: { x: 5000, y: 0, z: 5000 } };

  it('a fall transition fires the tumble exactly once — and the frame keeps playing', () => {
    const audio = new RecordedAudio();
    const director = new RideDirector({ audio, world });
    const fallen: PlayerState = { ...rider, condition: 'FALLEN' };

    expect(director.frame(rider, fallen, transport, 1 / 60, extras)).toBe(1);
    expect(audio.calls.filter((c) => c === 'fall')).toHaveLength(1);
    // The fall is not an early out: the continuous mix still ran, after it.
    expect(audio.calls.indexOf('update')).toBeGreaterThan(audio.calls.indexOf('fall'));

    // Still FALLEN next frame: no repeat, and nothing to rumble.
    expect(director.frame(fallen, fallen, transport, 1 / 60, extras)).toBeNull();
    expect(audio.calls.filter((c) => c === 'fall')).toHaveLength(1);
  });

  it('a landed trick: the cheer is sized by proximity, the animation by the trick', () => {
    const trick = [landing({ spinDeg: 360 })]; // raw size 0.25 + 0.5 = 0.75

    const near = new RecordedAudio();
    const seenNear: number[] = [];
    new RideDirector({ audio: near, world }).frame(rider, rider, transport, 1 / 60, {
      ...extras,
      trickLandings: trick,
      onCrowdCheer: (size) => seenNear.push(size),
    });
    expect(near.cheers).toEqual([0.75]); // full crowd: strength == raw size

    const away = new RecordedAudio();
    const seenAway: number[] = [];
    new RideDirector({ audio: away, world }).frame(far, far, transport, 1 / 60, {
      ...extras,
      trickLandings: trick,
      onCrowdCheer: (size) => seenAway.push(size),
    });
    expect(away.cheers).toEqual([0]); // nobody near: the cheer is silent…
    expect(seenAway).toEqual([0.75]); // …but the crowd still animates the trick
  });
});
