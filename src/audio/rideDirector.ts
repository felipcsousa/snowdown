import type { InputSnapshot } from '../simulation/state/InputSnapshot';
import { travelAlong } from '../simulation/physics/snowboardMath';
import type { PlayerState } from '../simulation/state/PlayerState';
import type { TransportStatus } from '../simulation/state/TransportState';
import type { TrickLanding } from '../simulation/systems/TrickSystem';
import type { Vec3 } from '../simulation/state/Vec3';
import {
  EdgeChangeDetector,
  crowdProximity,
  detectPop,
  nearestTowerDistance,
  surfaceMix,
  type CrowdSpot,
  type RideAudioInput,
} from './rideAudioMix';

/**
 * The ride soundscape's DECISION half — the per-frame judgement of what the
 * mountain sounds like, extracted verbatim from GameApp.updateAudio so it can
 * be driven by tests. Every frame it fires the discrete moments in order
 * (fall, pop, foliage, edge change, skate crunch, jib, chair clunk, cheers)
 * and hands the continuous mix to `RideAudio.update` once. RideAudio only
 * ramps toward these targets; this module is the part that decides them.
 *
 * Simulation in, audio calls out. The two things that are devices, not mix
 * rules, stay with the app: the gamepad rumble (frame() RETURNS the fall's
 * impact strength for it) and the crowd's animation (fired through
 * `extras.onCrowdCheer` beside each cheer, preserving the interleaved order).
 */

/**
 * What the director needs of the WebAudio half. Structural on purpose:
 * `RideAudio` satisfies it as-is, and tests can record calls with a tiny
 * stub — no interface extraction inside RideAudio, no mock framework.
 */
export interface RideSound {
  fall(): void;
  pop(): void;
  foliage(strength: number): void;
  edgeChange(intensity01: number): void;
  crunch(): void;
  jibOn(): void;
  liftClunk(): void;
  cheer(strength01: number): void;
  update(input: RideAudioInput, dtSec: number, liftTowerDistM?: number): void;
}

/** Static world facts the soundscape reads — built once from the mountain
 *  definition when the world becomes available. */
export interface RideWorld {
  /** Base areas the crowd murmur comes from (lift boarding, run finishes). */
  crowdSpots: CrowdSpot[];
  /** Chair path per lift id (the sheave-train clatter at each tower). */
  liftPaths: ReadonlyMap<string, readonly Vec3[]>;
  /** Icy-patch field over the mountain (0..1) — the pure rideAudioMix one. */
  iceField: (x: number, z: number) => number;
}

/** The chair, now and one frame ago — the pick-up/drop-off clunk is an edge. */
export interface TransportRead {
  status: TransportStatus;
  prevStatus: TransportStatus;
  /** Lift being ridden; null while riding the mountain. */
  liftId: string | null;
}

/** Per-frame reads that are not simulation state. */
export interface RideFrameExtras {
  /** The frame's sim input (brake/tuck shape scrape+wind; skate pops a crunch). */
  input: Pick<InputSnapshot, 'brake' | 'tuck' | 'skatePressed'>;
  /** Off the groomed pistes — the surface under the board turns to powder. */
  offPiste: boolean;
  /** Foliage touches drained from the renderer this frame (needles brushing). */
  foliage: readonly { strength: number }[];
  /** Trick landings — peeked, not consumed (the game layer drains them). */
  trickLandings: readonly TrickLanding[];
  /** The crowd's visual reaction, fired beside each cheer with the raw
   *  trick size (the crowd animates to the trick, not to its audibility). */
  onCrowdCheer?: (size: number) => void;
}

// --- cheer sizing -----------------------------------------------------------
// How a landed trick becomes a crowd reaction (0..1). The shape: landing at
// all already earns a base swell; each degree of spin and flip, each second
// of grab and jib slide, each metre of amplitude adds on top; a stomped
// landing (square, in the sweet spot) bonuses. 720° of spin — or a flip plus
// a held grab — saturates the crowd on its own.
const CHEER_BASE = 0.25;
/** Spin (deg) that would saturate the cheer alone: two full rotations. */
const CHEER_SPIN_FOR_MAX = 720;
/** Flip (deg) that would saturate it alone: one full rotation. */
const CHEER_FLIP_FOR_MAX = 360;
/** Per second of grab held in the air. */
const CHEER_PER_GRAB_SEC = 0.4;
/** Per second sliding a jib box (a ground trick earns its crowd too). */
const CHEER_PER_SLIDE_SEC = 0.3;
/** Stomped it square in the sweet spot: the crowd loves a stuck landing. */
const CHEER_PERFECT_BONUS = 0.2;
/** Per metre of amplitude (peak height and distance flown). */
const CHEER_PER_AMPLITUDE_M = 0.05;

/**
 * Raw trick size 0..1 — what the crowd SEES. Zero unless it was actually
 * ridden away: a crash or a sketchy save earns nothing.
 */
export function trickSize(landing: TrickLanding): number {
  if (!landing.clean || landing.grade === 'sketchy') return 0;
  return Math.min(
    1,
    CHEER_BASE +
      landing.spinDeg / CHEER_SPIN_FOR_MAX +
      Math.abs(landing.flipDeg) / CHEER_FLIP_FOR_MAX +
      landing.grabSec * CHEER_PER_GRAB_SEC +
      landing.slideSec * CHEER_PER_SLIDE_SEC +
      (landing.perfect ? CHEER_PERFECT_BONUS : 0) +
      landing.amplitudeM * CHEER_PER_AMPLITUDE_M,
  );
}

/**
 * The crowd's AUDIBLE reaction to a landing: the trick's size scaled by how
 * many people are around to hear it. The visual pair is `trickSize` — the
 * app layers `audio.cheer(cheerSize(...))` over `cheerCrowd(trickSize(...))`.
 */
export function cheerSize(landing: TrickLanding, proximity: number): number {
  return trickSize(landing) * proximity;
}

/** A fall is the frame's full-strength impact; the app turns it into the
 *  gamepad rumble (a device, not a mix rule). */
const FALL_IMPACT_STRENGTH = 1;

export class RideDirector {
  private readonly audio: RideSound;
  private readonly world: RideWorld;
  /** Edge-to-edge transitions: the sweep through flat must not re-trigger. */
  private readonly edgeChanges = new EdgeChangeDetector();

  constructor({ audio, world }: { audio: RideSound; world: RideWorld }) {
    this.audio = audio;
    this.world = world;
  }

  /**
   * One frame of the ride soundscape: the continuous mix from the simulation
   * (edge, skid, surface, speed, posture, place) plus the discrete moments —
   * fall, pop, edge change, skate push, lift pick-up/drop-off, a crowd cheer
   * for a clean trick landed near people. A fall is not an early out: the
   * frame keeps playing (the tumble sits inside the ongoing mix).
   *
   * @returns the fall's impact strength (0..1) on the frame the rider goes
   * down — for the app's gamepad rumble — else null.
   */
  frame(
    prev: PlayerState,
    curr: PlayerState,
    transport: TransportRead,
    dtSec: number,
    extras: RideFrameExtras,
  ): number | null {
    const fell = curr.condition === 'FALLEN' && prev.condition !== 'FALLEN';
    if (fell) this.audio.fall();
    if (detectPop(prev, curr)) this.audio.pop();
    for (const touch of extras.foliage) this.audio.foliage(touch.strength);
    const edgeChange = this.edgeChanges.update(curr);
    if (edgeChange > 0) this.audio.edgeChange(edgeChange);
    if (extras.input.skatePressed) this.audio.crunch();
    if (curr.jibSec > 0 && prev.jibSec === 0) this.audio.jibOn();
    const onLift = transport.status === 'ON_LIFT';
    if (onLift !== (transport.prevStatus === 'ON_LIFT')) this.audio.liftClunk();

    const crowd = crowdProximity(curr.position.x, curr.position.z, this.world.crowdSpots);
    // Landings drained by the game layer after this: peek, don't consume.
    for (const landing of extras.trickLandings) {
      const size = trickSize(landing);
      if (size <= 0) continue;
      this.audio.cheer(cheerSize(landing, crowd));
      extras.onCrowdCheer?.(size);
    }

    const along = travelAlong(curr.velocity, curr.boardForward);
    const liftPath = transport.liftId ? this.world.liftPaths.get(transport.liftId) : undefined;
    this.audio.update(
      {
        riding: transport.status === 'RIDING' && curr.condition === 'RIDING' && !curr.onFoot,
        grounded: curr.grounded,
        onLift,
        onFoot: curr.onFoot,
        speedMs: Math.hypot(curr.velocity.x, curr.velocity.y, curr.velocity.z),
        edgeAngleDeg: curr.board.edgeAngleDeg,
        edgePressure: curr.board.edgePressure,
        skidRatio: curr.board.skidRatio,
        brake: extras.input.brake,
        tuck: extras.input.tuck,
        roughness: curr.surfaceRoughness,
        travelSign: along < -0.2 ? -1 : 1,
        surface: surfaceMix(
          extras.offPiste,
          curr.slopeAngleDeg,
          this.world.iceField(curr.position.x, curr.position.z),
        ),
        crowd,
        onJib: curr.jibSec > 0,
        jibWobble: Math.abs(curr.jibBalance),
      },
      dtSec,
      onLift && liftPath
        ? nearestTowerDistance(curr.position.x, curr.position.z, liftPath)
        : Infinity,
    );
    return fell ? FALL_IMPACT_STRENGTH : null;
  }
}
