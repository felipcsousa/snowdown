import type { KickerDefinition } from '../mountain/MountainDefinition';
import { kickerRampAt, onPopLip } from '../mountain/parkGeometry';
import type { PlayerState } from '../state/PlayerState';

/**
 * Loaded-pop policy (P20) — ONE home for the charge curve, the takeoff
 * bonuses, the release window AND the press→charge→release→arm→fire state
 * machine (PopController). The Simulation feeds it the jump edges and relays
 * the release to the trick judge, the physics spends the impulse through
 * popCanFire, the presentation reads the charge: all import from here so the
 * numbers can never drift apart.
 */

/** Longest useful pop load (s): past it, holding adds nothing. */
export const POP_MAX_CHARGE_SEC = 0.45;
/** Impulse scale of a tap and of a full load. */
export const POP_TAP_SCALE = 0.78;
export const POP_FULL_SCALE = 1.05;
/** Extra impulse for a release inside the lip window. */
export const LIP_POP_BONUS = 1.1;
/** Share of the pop that survives on a kicker ramp (the ramp lifts). */
export const KICKER_POP_SHARE = 0.5;
/** Grace after leaving the snow in which a released pop still fires (s). */
export const POP_COYOTE_SEC = 0.12;
/** Control authority a tick needs for an armed pop to fire on it. */
export const POP_MIN_CONTROL_AUTHORITY = 0.99;

/** Pop impulse scale for `chargeSec` of load (eased: early load counts most). */
export function popScaleFor(chargeSec: number): number {
  const t = Math.min(1, Math.max(0, chargeSec / POP_MAX_CHARGE_SEC));
  return POP_TAP_SCALE + (POP_FULL_SCALE - POP_TAP_SCALE) * (1 - (1 - t) * (1 - t));
}

/** Normalised pop load 0..1 (the presentation's crouch amount). */
export function popCharge01(chargeSec: number): number {
  return Math.min(1, Math.max(0, chargeSec / POP_MAX_CHARGE_SEC));
}

/** Grounded, or only just airborne (a late release off a lip still pops). */
export function canPop(player: Readonly<PlayerState>, grounded = player.grounded): boolean {
  return grounded || (player.airtimeSec > 0 && player.airtimeSec < POP_COYOTE_SEC);
}

/**
 * The one fire predicate, shared by the arming loop (Simulation) and the
 * impulse site (SnowboardPhysicsSystem): an armed pop may spend itself on a
 * tick where the rider can pop (grounded / coyote) AND has (nearly) full
 * control. One definition so arming and spending can never drift apart.
 */
export function popCanFire(
  player: Readonly<PlayerState>,
  grounded = player.grounded,
  controlAuthority = player.controlAuthority,
): boolean {
  return canPop(player, grounded) && controlAuthority > POP_MIN_CONTROL_AUTHORITY;
}

/** One tick's worth of the discrete jump stream, plus the tick's clocks. */
export interface PopTickInput {
  /** Jump pressed this tick (edge). */
  pressed: boolean;
  /** Jump held this tick. */
  held: boolean;
  /** Jump released this tick (edge). */
  released: boolean;
  /** Sim time at this tick (s) and the fixed step (s). */
  nowSec: number;
  dtSec: number;
  /** How long a released pop stays armed (s) — tuning popBufferMs / 1000. */
  bufferSec: number;
  /** Kickers probed at the release (which ramp lifts, lip window). */
  kickers: readonly KickerDefinition[];
}

/** What a release this tick decided (the Simulation relays it to the judge). */
export interface PopRelease {
  /** Load the pop fired with (s) — what the trick judge scores. */
  chargeSec: number;
  /** Released inside the lip window (timed bonus). */
  onLip: boolean;
  /** Released with the board already off the snow (late). */
  late: boolean;
}

/**
 * The pop state machine (P20): the press starts LOADING (knees sink), the
 * load grows while the jump is held on the snow, the release computes the
 * impulse scale (load × lip bonus × ramp share) and ARMS the pop for the
 * buffer window; the first tick that can fire (popCanFire) spends it and
 * disarms — exactly once per press, however ticks group into frames.
 * `player.popChargeSec` is the presentation's view of the load and is
 * maintained here.
 */
export class PopController {
  private charging = false;
  private armedUntilSec = -1;
  private armedScale = 1;

  /** Advances the FSM one tick; returns the release decision when the load
   *  was released THIS tick (null otherwise). */
  tick(input: PopTickInput, player: PlayerState): PopRelease | null {
    if (input.pressed) {
      this.charging = true;
      player.popChargeSec = 0;
    }
    if (this.charging && input.held && player.grounded) {
      player.popChargeSec = Math.min(POP_MAX_CHARGE_SEC, player.popChargeSec + input.dtSec);
    }
    if (!input.released || !this.charging) return null;
    this.charging = false;
    const chargeSec = player.popChargeSec;
    const ramp = kickerRampAt(input.kickers, player.groundPoint.x, player.groundPoint.z);
    const onRamp = ramp !== null && (player.grounded || player.airtimeSec < POP_COYOTE_SEC);
    const onLip = onRamp && onPopLip(ramp.kicker, ramp.station.along);
    // On a kicker the ramp does the lifting: the legs only add to it.
    this.armedScale =
      popScaleFor(chargeSec) * (onLip ? LIP_POP_BONUS : 1) * (onRamp ? KICKER_POP_SHARE : 1);
    player.popChargeSec = 0;
    this.armedUntilSec = input.nowSec + input.bufferSec;
    return { chargeSec, onLip, late: !player.grounded };
  }

  /** An armed pop is still live at `nowSec` (inside the release buffer). */
  armed(nowSec: number): boolean {
    return this.armedUntilSec > nowSec;
  }

  /** Impulse scale the armed pop will fire with. */
  get scale(): number {
    return this.armedScale;
  }

  /** The physics spent the pop (or the rider warped): nothing is armed. */
  disarm(): void {
    this.armedUntilSec = -1;
  }

  /** Riding left the board (on foot, transport): the load is dropped. The
   *  arming is untouched — a buffered press survives the same tick's mode
   *  flip exactly as it did inline. */
  cancelCharge(player: PlayerState): void {
    this.charging = false;
    player.popChargeSec = 0;
  }
}
