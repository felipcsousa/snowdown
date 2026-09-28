import type { JibStyle, LandingGrade, PlayerState, TrickGrab } from '../state/PlayerState';
import type { JibDefinition, KickerDefinition, KickerSize } from '../mountain/MountainDefinition';
import { jibStation, kickerRampAt, landingZone, type LandingZone } from '../mountain/parkGeometry';
import { wrapPi } from '../math';

/** Top air spin rate at full steer (rad/s): a 360 needs ~0.9 s of air. */
export const TRICK_SPIN_RATE = 7.2;
/** Top flip rate at full nose/tail weight (rad/s). */
export const TRICK_FLIP_RATE = 5.8;
/** How fast the spin rate follows the steering (1/s): rotation has inertia. */
export const SPIN_RESPONSE = 5;
/** How fast a released spin/flip stops (1/s) — the rider has to plan it. */
export const SPIN_STOP = 7;
/** Spin rate a full wind-up throws at takeoff (rad/s). */
export const WINDUP_SPIN_RATE = 5.2;
/** Spin only starts after this much air — unless the rider popped or left
 *  a kicker lip (rollers never twist the rider) (s). */
const TRICK_MIN_AIR_SEC = 0.25;
/** Landings shorter than this never count as tricks (s). */
const TRICK_LANDING_MIN_AIR_SEC = 0.35;
/** Rotation left over at touchdown that still lands (rad, ≈46°). */
export const TRICK_LANDING_TOLERANCE_RAD = 0.8;
/** Flips are less forgiving than spins (rad, ≈37°). */
export const TRICK_FLIP_TOLERANCE_RAD = 0.65;
/** Leftover rotation that still reads as STOMPED (rad, ≈14°). */
export const TRICK_PERFECT_RAD = 0.25;
/** Impact the legs soak on a prepared / half-prepared landing (m/s). */
export const PREPARED_ABSORB_MS = 3;
export const PARTIAL_ABSORB_MS = 1;
/** Spotting: a slow, nearly square rotation near the snow gets squared up. */
const SPOT_MAX_RATE = 2.6;
const SPOT_HEIGHT_M = 3;
const SPOT_CORRECT_RAD_S = 1.6;
/** Grab input threshold. */
const GRAB_INPUT = 0.5;
/** Nose/tail weight that selects a flip (or a nose/tail grab). */
const AXIS_INPUT = 0.5;
/** A pop noted this recently belongs to the takeoff (s). */
const POP_NOTE_SEC = 0.3;
/** Jib contact: extra lateral slack (m) and height band over the top (m). */
const JIB_SLACK_M = 0.25;
const JIB_TOP_BAND_M = 0.45;
/** Slides shorter than this don't score (s). */
const JIB_MIN_SEC = 0.3;
/** Entry angle between travel and the box (deg) past which the board
 *  skates straight off the side. */
const JIB_MAX_ENTRY_DEG = 34;

/** One landed (or botched) trick, drained by the game layer for scoring. */
export interface TrickLanding {
  tick: number;
  airtimeSec: number;
  /** Completed full rotations × 360 (0, 360, 720, …). */
  spinDeg: number;
  /** Completed flips × 360 (signed: + = backflip, − = frontflip). */
  flipDeg: number;
  grabSec: number;
  grab: TrickGrab;
  /** Landed on the board (stomped, clean or sketchy). */
  clean: boolean;
  /** Stomped: nearly square, quiet and in the sweet spot. */
  perfect: boolean;
  /** Jib slide (s) — a ground trick: airtime/spin are 0 then. */
  slideSec: number;
  // --- P20: preparation, risk, identity -------------------------------
  grade: LandingGrade;
  /** 0..1: how well it was taken off, ridden and put down. */
  quality: number;
  /** Direction of the spin (sign of trickSpinRad), 0 = none. */
  spinSign: -1 | 0 | 1;
  /** Took off riding tail-first. */
  switchIn: boolean;
  /** Peak height over the takeoff and horizontal distance flown (m). */
  amplitudeM: number;
  distanceM: number;
  /** Park feature the trick was done on/off (kicker or jib id). */
  featureId: string | null;
  kickerSize: KickerSize | null;
  landingZone: LandingZone;
  /** Released the pop on the lip. */
  lipPop: boolean;
  /** Grab style 0..1 (held share of the air, let go in time). */
  grabQuality: number;
  /** Still grabbing at touchdown. */
  lateRelease: boolean;
  jibStyle: JibStyle;
  /** Short reasons that shaped the grade (HUD detail). */
  notes: string[];
}

export interface TrickInput {
  steering: number;
  tuck: number;
  /** −1 = nose weight, +1 = tail weight. */
  frontBackWeight: number;
  brake: number;
}

/** Distance along/across a jib and whether a ground contact is on its top. */
export function onJib(jib: JibDefinition, x: number, y: number, z: number): boolean {
  const st = jibStation(jib, x, z);
  if (st.t < 0 || st.t > 1) return false;
  if (Math.abs(st.offset) > jib.halfWidth + JIB_SLACK_M) return false;
  const top = jib.a.y + (jib.b.y - jib.a.y) * st.t;
  return y > top - 0.15 && y < top + JIB_TOP_BAND_M;
}

interface Takeoff {
  x: number;
  y: number;
  z: number;
  kicker: KickerDefinition | null;
  popped: boolean;
  lipPop: boolean;
  switchIn: boolean;
}

interface Slide {
  jib: JibDefinition;
  style: JibStyle;
  entryQuality: number;
  balanceAbs: number;
  sec: number;
  t: number;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Leftover past the nearest square (rad); anything under π is no rotation. */
function leftover(rad: number): number {
  return Math.abs(rad) < Math.PI ? 0 : Math.abs(wrapPi(rad));
}

/**
 * Tricks (deterministic, tick-driven), P20.
 *
 * Preparation: steering on the approach winds the rider up (the takeoff
 * throws that into the spin), the pop is loaded and timed on the lip
 * (Simulation → notePopRelease). In the air the rotation has inertia — the
 * spin rate follows the steering, and a released spin takes time to stop —
 * so a 360 must be planned; a slow, nearly square rotation near the snow is
 * "spotted" square. Nose/tail weight flips, unless a grab is held (then it
 * picks nose/tail; brake = method; neutral = indy).
 *
 * Risk: at touchdown the leftover rotation, residual spin rate, grab still
 * held, where on the jump it lands (knuckle / sweet spot / long), the impact
 * and the edge grade the landing: stomped › clean › sketchy (speed lost) ›
 * crash (the rider goes down). Jibs are balanced, not timed: entry angle,
 * staying centred and flat, and the exit decide the slide.
 */
export class TrickSystem {
  readonly landings: TrickLanding[] = [];
  private airSec = 0;
  /** Spawn drops are not jumps: tricks arm after the first ground contact. */
  private armed = false;
  /** Approach wind-up (steering held on the snow), −1..1. */
  private windUp = 0;
  private spinRate = 0;
  private flipRate = 0;
  private spinStarted = false;
  private peakY = 0;
  private takeoff: Takeoff | null = null;
  private grabbing = false;
  private popNote: { charge: number; onLip: boolean; late: boolean; age: number } | null = null;
  private slide: Slide | null = null;
  /** Seconds since the last pop note (a pop off the end of a jib). */
  private sincePop = 99;
  private absorb = 0;

  /**
   * Extra impact (m/s) the rider's legs soak on THIS tick's landing: a
   * prepared landing (rotation stopped and squared, grab let go) is
   * absorbed; one still whipping round or holding the board is not. The
   * rider-condition hard-landing check adds it to its threshold.
   */
  get landingAbsorbMs(): number {
    return this.absorb;
  }

  /**
   * @param fallImpactMs the rider-condition hard-landing threshold: a
   *   touchdown at or past it is a crash for the judge too (the two must
   *   never disagree — same normal projection, same number).
   */
  constructor(
    private readonly jibs: readonly JibDefinition[] = [],
    private readonly kickers: readonly KickerDefinition[] = [],
    private readonly fallImpactMs = Infinity,
  ) {}

  /** The Simulation released a loaded pop this tick. */
  notePopRelease(chargeSec: number, onLip: boolean, late: boolean): void {
    this.popNote = { charge: chargeSec, onLip, late, age: 0 };
    this.sincePop = 0;
  }

  /** Returns true when this tick is a botched landing (forces a fall). */
  update(
    prev: Readonly<PlayerState>,
    curr: PlayerState,
    input: TrickInput,
    dtSec: number,
    tick: number,
  ): boolean {
    if (this.popNote) {
      this.popNote.age += dtSec;
      if (this.popNote.age > POP_NOTE_SEC) this.popNote = null;
    }
    this.sincePop += dtSec;
    this.absorb = 0;
    if (!curr.grounded) {
      if (this.slide) this.endSlide(curr, tick, true);
      if (this.airSec === 0) this.beginAir(prev, curr);
      this.airSec += dtSec;
      this.peakY = Math.max(this.peakY, curr.position.y);
      if (this.armed && curr.condition === 'RIDING') this.airControl(curr, input, dtSec);
      return false;
    }

    let botched = false;
    if (this.armed && !prev.grounded && this.airSec >= TRICK_LANDING_MIN_AIR_SEC) {
      botched = this.land(prev, curr, input, tick);
    }
    this.armed = true;
    this.airSec = 0;
    this.takeoff = null;
    this.spinRate = 0;
    this.flipRate = 0;
    this.spinStarted = false;
    this.grabbing = false;
    curr.trickSpinRad = 0;
    curr.trickFlipRad = 0;
    curr.trickGrabSec = 0;
    curr.trickGrab = 'none';
    // Wind-up: steering held on the snow loads the shoulders for the spin.
    if (curr.condition === 'RIDING') {
      this.windUp += (input.steering - this.windUp) * Math.min(1, dtSec * 4);
    } else {
      this.windUp = 0;
    }
    return this.updateJib(curr, input, dtSec, tick) || botched;
  }

  private beginAir(prev: Readonly<PlayerState>, curr: PlayerState): void {
    const g = prev.groundPoint;
    const ramp = kickerRampAt(this.kickers, g.x, g.z);
    const note = this.popNote;
    const hv = Math.hypot(prev.velocity.x, prev.velocity.z);
    const along =
      hv > 1e-3
        ? (prev.velocity.x * prev.boardForward.x + prev.velocity.z * prev.boardForward.z) / hv
        : 1;
    this.takeoff = {
      x: prev.position.x,
      y: prev.position.y,
      z: prev.position.z,
      kicker: ramp && ramp.station.along > ramp.kicker.length - 3 ? ramp.kicker : null,
      popped: note !== null,
      lipPop: note?.onLip ?? false,
      switchIn: along < -0.3,
    };
    this.popNote = null;
    this.peakY = curr.position.y;
    // A new air: the last landing's grade no longer describes the rider.
    curr.landingGrade = 'none';
  }

  private airControl(curr: PlayerState, input: TrickInput, dt: number): void {
    const t = this.takeoff;
    const launched = t !== null && (t.popped || t.kicker !== null);
    if (!launched && this.airSec <= TRICK_MIN_AIR_SEC) return;
    if (!this.spinStarted) {
      // The wind-up leaves with the board: a prepared spin starts turning.
      this.spinRate = launched ? this.windUp * WINDUP_SPIN_RATE : 0;
      this.spinStarted = true;
    }
    const steer = Math.max(-1, Math.min(1, input.steering));
    const spinTarget = steer * TRICK_SPIN_RATE;
    const spinK = Math.abs(steer) > 0.1 ? SPIN_RESPONSE : SPIN_STOP;
    this.spinRate += (spinTarget - this.spinRate) * Math.min(1, dt * spinK);

    const grabHeld = input.tuck > GRAB_INPUT;
    if (grabHeld) {
      if (curr.trickGrab === 'none') curr.trickGrab = pickGrab(input);
      curr.trickGrabSec += dt;
      this.grabbing = true;
    } else {
      this.grabbing = false;
    }
    let flipTarget = 0;
    if (!grabHeld && Math.abs(input.frontBackWeight) > AXIS_INPUT) {
      // + tail weight → backflip (+), nose weight → frontflip (−)
      flipTarget = Math.sign(input.frontBackWeight) * TRICK_FLIP_RATE;
    }
    const flipK = flipTarget !== 0 ? SPIN_RESPONSE : SPIN_STOP;
    this.flipRate += (flipTarget - this.flipRate) * Math.min(1, dt * flipK);

    // Spotting the landing: slow, nearly square and close to the snow — the
    // rider squares it up. Still whipping round: no help.
    const falling = curr.velocity.y < 0 && curr.distanceFromGround < SPOT_HEIGHT_M;
    curr.trickSpinRad += this.spinRate * dt;
    curr.trickFlipRad += this.flipRate * dt;
    if (falling && steer === 0) {
      curr.trickSpinRad = spot(curr.trickSpinRad, this.spinRate, dt);
    }
    if (falling && flipTarget === 0) {
      curr.trickFlipRad = spot(curr.trickFlipRad, this.flipRate, dt);
    }
  }

  private land(
    prev: Readonly<PlayerState>,
    curr: PlayerState,
    input: TrickInput,
    tick: number,
  ): boolean {
    const spin = curr.trickSpinRad;
    const flip = curr.trickFlipRad;
    const spinLeft = leftover(spin);
    const flipLeft = leftover(flip);
    // A half-hearted flip (< 180°) that never came round is a crash too:
    // the rider lands on their back/face.
    const flipStub = Math.abs(flip) >= 0.9 && Math.abs(flip) < Math.PI;
    const lateRelease = this.grabbing && input.tuck > GRAB_INPUT;
    const rotated = Math.abs(spin) >= Math.PI || Math.abs(flip) >= Math.PI;
    const t = this.takeoff;
    const zone: LandingZone = t?.kicker
      ? landingZone(t.kicker, curr.position.x, curr.position.z)
      : 'none';
    const n = curr.groundNormal;
    const impactN = Math.max(
      0,
      -(prev.velocity.x * n.x + prev.velocity.y * n.y + prev.velocity.z * n.z),
    );
    const notes: string[] = [];

    const whipping =
      Math.abs(this.spinRate) / TRICK_SPIN_RATE + Math.abs(this.flipRate) / TRICK_FLIP_RATE;
    const prepared = !lateRelease && whipping < 0.35 && spinLeft <= 0.35 && flipLeft <= 0.35;
    this.absorb = prepared ? PREPARED_ABSORB_MS : lateRelease ? 0 : PARTIAL_ABSORB_MS;
    const slammed = impactN >= this.fallImpactMs + this.absorb;
    if (slammed) notes.push('pouso duro');
    // Survived only thanks to the legs: heavy, it costs the flow.
    const heavy = !slammed && impactN >= this.fallImpactMs;
    let crash =
      slammed ||
      spinLeft > TRICK_LANDING_TOLERANCE_RAD ||
      flipLeft > TRICK_FLIP_TOLERANCE_RAD ||
      flipStub ||
      // Still holding the board through a flip landing: no legs to land on.
      (lateRelease && Math.abs(flip) >= Math.PI);
    let penalty = 0;
    penalty += (spinLeft / TRICK_LANDING_TOLERANCE_RAD) * 0.3;
    penalty += (flipLeft / TRICK_FLIP_TOLERANCE_RAD) * 0.3;
    const whip =
      clamp01(Math.abs(this.spinRate) / TRICK_SPIN_RATE) * 0.3 +
      clamp01(Math.abs(this.flipRate) / TRICK_FLIP_RATE) * 0.3;
    if (whip > 0.12) notes.push('ainda girando');
    penalty += whip;
    if (lateRelease) {
      penalty += 0.35;
      notes.push('soltou tarde');
    }
    if (zone === 'knuckle') {
      penalty += 0.4;
      notes.push('knuckle');
    } else if (zone === 'long') {
      penalty += 0.15;
      notes.push('passou do pouso');
    } else if (zone === 'sweet') {
      penalty -= 0.1;
    }
    const impactPenalty = clamp01((impactN - 4) / 8) * 0.4 + (heavy ? 0.3 : 0);
    if (impactPenalty > 0.15) notes.push('pouso pesado');
    penalty += impactPenalty;
    if (Math.abs(curr.board.edgeAngleDeg) > 18) penalty += 0.12;
    // A spun landing that is also late, heavy and whipping falls over.
    if (rotated && penalty > 1.25) crash = true;
    const quality = crash ? 0 : clamp01(1 - penalty);
    const grade: LandingGrade = crash
      ? 'crash'
      : quality >= 0.82 && spinLeft <= TRICK_PERFECT_RAD && flipLeft <= TRICK_PERFECT_RAD
        ? 'stomped'
        : quality >= 0.5
          ? 'clean'
          : 'sketchy';
    if (t?.lipPop) notes.unshift('pop na lip');
    if (grade === 'sketchy') {
      // Sketchy: it stays on its feet, but scrubs speed getting it back.
      curr.velocity.x *= 0.82;
      curr.velocity.z *= 0.82;
    }
    curr.landingQuality = quality;
    curr.landingGrade = grade;

    const grabSec = curr.trickGrabSec;
    const grabQuality =
      grabSec > 0
        ? clamp01(grabSec / Math.max(0.3, this.airSec * 0.55)) * (lateRelease ? 0.4 : 1)
        : 0;
    const dx = curr.position.x - (t?.x ?? curr.position.x);
    const dz = curr.position.z - (t?.z ?? curr.position.z);
    this.landings.push({
      tick,
      airtimeSec: this.airSec,
      spinDeg: Math.round(Math.abs(spin) / (Math.PI * 2)) * 360,
      flipDeg: Math.sign(flip) * Math.round(Math.abs(flip) / (Math.PI * 2)) * 360,
      grabSec,
      grab: grabSec > 0 ? curr.trickGrab : 'none',
      clean: !crash,
      perfect: grade === 'stomped',
      slideSec: 0,
      grade,
      quality,
      spinSign: Math.abs(spin) >= Math.PI ? (Math.sign(spin) as -1 | 1) : 0,
      switchIn: t?.switchIn ?? false,
      amplitudeM: Math.max(0, this.peakY - (t?.y ?? this.peakY)),
      distanceM: Math.hypot(dx, dz),
      featureId: t?.kicker?.id ?? null,
      kickerSize: t?.kicker?.size ?? null,
      landingZone: zone,
      lipPop: t?.lipPop ?? false,
      grabQuality,
      lateRelease,
      jibStyle: 'none',
      notes,
    });
    return crash;
  }

  // --- jibs -----------------------------------------------------------------

  private updateJib(curr: PlayerState, input: TrickInput, dt: number, tick: number): boolean {
    const g = curr.groundPoint;
    const jib =
      curr.condition === 'RIDING' ? (this.jibs.find((j) => onJib(j, g.x, g.y, g.z)) ?? null) : null;
    if (!jib) {
      if (this.slide) this.endSlide(curr, tick, false);
      return false;
    }
    const st = jibStation(jib, g.x, g.z);
    if (!this.slide || this.slide.jib !== jib) {
      if (this.slide) this.endSlide(curr, tick, false);
      // Entry: how square the rider came at the box, and how the board sits
      // on it (along = 50-50, across = boardslide).
      const hv = Math.hypot(curr.velocity.x, curr.velocity.z) || 1;
      const entryCos = Math.abs((curr.velocity.x * st.ux + curr.velocity.z * st.uz) / hv);
      const entryDeg = (Math.acos(Math.min(1, entryCos)) * 180) / Math.PI;
      const boardCos = Math.abs(curr.boardForward.x * st.ux + curr.boardForward.z * st.uz);
      const boardDeg = (Math.acos(Math.min(1, boardCos)) * 180) / Math.PI;
      const style: JibStyle = boardDeg > 55 ? 'boardslide' : '50-50';
      const entryQuality = clamp01(1 - entryDeg / JIB_MAX_ENTRY_DEG);
      this.slide = { jib, style, entryQuality, balanceAbs: 0, sec: 0, t: st.t };
      // A crooked entry starts off balance, toward the side it came from.
      curr.jibBalance = Math.sign(st.offset || 1) * (1 - entryQuality) * 0.9;
      if (entryDeg > JIB_MAX_ENTRY_DEG) curr.jibBalance = Math.sign(st.offset || 1) * 1.2;
    }
    const slide = this.slide;
    // Balance: off the centreline and on an edge both tip the rider over;
    // the box wobbles a little more at speed. Deterministic (tick-seeded).
    const speed = Math.hypot(curr.velocity.x, curr.velocity.z);
    const wobble = Math.sin(tick * 0.37 + slide.sec * 5.1) * 0.12 * clamp01(speed / 14);
    const target = (st.offset / jib.halfWidth) * 0.85 + curr.board.edgeAngleDeg / 28 + wobble;
    curr.jibBalance += (target - curr.jibBalance) * Math.min(1, dt * 4);
    const press = slide.style === '50-50' && Math.abs(input.frontBackWeight) > AXIS_INPUT;
    curr.jibStyle = press ? (input.frontBackWeight < 0 ? 'nose-press' : 'tail-press') : slide.style;
    slide.sec += dt;
    slide.t = st.t;
    slide.balanceAbs += Math.abs(curr.jibBalance) * dt;
    curr.jibSec += dt;
    if (Math.abs(curr.jibBalance) > 1.15) {
      // Off the side: on an edge that's a caught edge (down), flat it's a
      // step-off (no score, no fall).
      const caught = Math.abs(curr.board.edgeAngleDeg) > 22;
      this.endSlide(curr, tick, false, true);
      return caught;
    }
    return false;
  }

  private endSlide(curr: PlayerState, tick: number, poppedOff: boolean, bailed = false): void {
    const slide = this.slide;
    this.slide = null;
    const sec = curr.jibSec;
    curr.jibSec = 0;
    curr.jibBalance = 0;
    const style = curr.jibStyle === 'none' ? (slide?.style ?? '50-50') : curr.jibStyle;
    curr.jibStyle = 'none';
    if (!slide || bailed || sec < JIB_MIN_SEC || curr.condition !== 'RIDING') return;
    const reachedEnd = slide.t > 0.85;
    const popOut = poppedOff && this.sincePop < 0.4;
    const centred = clamp01(1 - slide.balanceAbs / Math.max(sec, 1e-3));
    // A boardslide must be turned back (or popped) off the end.
    const hv = Math.hypot(curr.velocity.x, curr.velocity.z) || 1;
    const straight =
      Math.abs(
        (curr.boardForward.x * curr.velocity.x + curr.boardForward.z * curr.velocity.z) / hv,
      ) > 0.8;
    const exit = !reachedEnd ? 0.3 : popOut || straight ? 1 : 0.55;
    const quality = clamp01(slide.entryQuality * 0.3 + centred * 0.5 + exit * 0.2);
    const notes: string[] = [];
    if (popOut) notes.push('pop out');
    if (!reachedEnd) notes.push('saiu cedo');
    if (slide.entryQuality < 0.5) notes.push('entrada torta');
    this.landings.push({
      tick,
      airtimeSec: 0,
      spinDeg: 0,
      flipDeg: 0,
      grabSec: 0,
      grab: 'none',
      clean: true,
      perfect: quality >= 0.82,
      slideSec: sec,
      grade: quality >= 0.82 ? 'stomped' : quality >= 0.5 ? 'clean' : 'sketchy',
      quality,
      spinSign: 0,
      switchIn: false,
      amplitudeM: 0,
      distanceM: sec * Math.hypot(curr.velocity.x, curr.velocity.z),
      featureId: slide.jib.id ?? null,
      kickerSize: null,
      landingZone: 'none',
      lipPop: false,
      grabQuality: 0,
      lateRelease: false,
      jibStyle: style,
      notes,
    });
  }

  /** Transport took the body: no trick in progress. */
  reset(player: PlayerState): void {
    this.airSec = 0;
    this.spinRate = 0;
    this.flipRate = 0;
    this.windUp = 0;
    this.slide = null;
    this.takeoff = null;
    player.trickSpinRad = 0;
    player.trickFlipRad = 0;
    player.trickGrabSec = 0;
    player.trickGrab = 'none';
    player.jibSec = 0;
    player.jibBalance = 0;
    player.jibStyle = 'none';
  }
}

/** Squares up a slow rotation toward the nearest whole turn. */
function spot(rad: number, rate: number, dt: number): number {
  if (Math.abs(rate) > SPOT_MAX_RATE) return rad;
  const err = wrapPi(rad);
  if (Math.abs(err) > 1.1) return rad;
  const step = Math.min(Math.abs(err), SPOT_CORRECT_RAD_S * dt);
  return rad - Math.sign(err) * step;
}

function pickGrab(input: TrickInput): TrickGrab {
  if (input.brake > GRAB_INPUT) return 'method';
  if (input.frontBackWeight < -AXIS_INPUT) return 'nose';
  if (input.frontBackWeight > AXIS_INPUT) return 'tail';
  return 'indy';
}
