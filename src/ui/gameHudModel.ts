import type { SimulationState } from '../simulation/state/SimulationState';
import {
  pisteById,
  regionContains,
  type MountainDefinition,
  type PisteDifficulty,
} from '../simulation/mountain/MountainDefinition';
import { FIXED_DT } from '../simulation/config';
import { formatSec } from '../simulation/format';
import type { PisteInfo } from '../simulation/game/GameSession';
import type { GameHudModel, HudTouchAction, MedalTarget } from './GameHud';

/**
 * Pure mapping sim + game session → player HUD (the test surface for the
 * HUD rules: prompts, run card, medal targets, lift progress). Every prompt
 * is worded here, for the input device in the context — the view renders
 * `prompt` verbatim, no string-matching.
 */

/** The devices the HUD wording follows (GameApp publishes it on <body>). */
export type InputDevice = 'keyboard' | 'gamepad' | 'touch';

/**
 * Something the interact button does here besides a lift, structured so the
 * wording stays the model's business: the controller reports WHAT is on
 * offer, the model says HOW to ask for it on each device.
 */
export type InteractOffer =
  | { kind: 'pickup'; subject?: string }
  | { kind: 'lesson'; subject?: string }
  | { kind: 'lesson-repeat'; subject?: string }
  | { kind: 'lodge' }
  | { kind: 'guide' };

export interface GameHudContext {
  state: Readonly<SimulationState>;
  definition: MountainDefinition;
  score: number;
  combo: number;
  tokensGot: number;
  tokensTotal: number;
  /** Piste of the run in progress (from its start gate). */
  runPiste: PisteInfo | null;
  /** Map altitude of y = 0 and metres per world metre (display only). */
  altitude: { baseM: number; scale: number };
  /** Input device the prompt is worded for. */
  inputDevice: InputDevice;
  /** Something the interact button would do here besides a lift (a lesson). */
  interactOffer?: InteractOffer | null;
}

const BOARD_SPEED_MS = 4;

export function buildGameHudModel(ctx: GameHudContext): GameHudModel {
  const { state, definition } = ctx;
  const p = state.player;
  const speed = Math.hypot(p.velocity.x, p.velocity.y, p.velocity.z);
  const altitude = Math.round(ctx.altitude.baseM + p.position.y * ctx.altitude.scale);

  let run: GameHudModel['run'] = null;
  if (state.run.status === 'RUNNING' && ctx.runPiste) {
    const elapsed = state.run.elapsedTicks * FIXED_DT;
    const piste = pisteById(definition, ctx.runPiste.id);
    const medals = ['gold', 'silver', 'bronze'] as const;
    const targets: MedalTarget[] = medals.map((medal, i) => ({
      medal,
      text: formatSec(ctx.runPiste!.medals[i]!),
      live: elapsed <= ctx.runPiste!.medals[i]!,
    }));
    run = {
      name: ctx.runPiste.name,
      badge: piste?.difficulty ?? 'blue',
      time: formatSec(elapsed),
      targets,
    };
  }

  const prompt = promptLine(ctx, speed);

  return {
    speedKmh: speed * 3.6,
    condition: p.condition,
    onFoot: p.onFoot,
    score: ctx.score,
    combo: ctx.combo,
    tokensGot: ctx.tokensGot,
    tokensTotal: ctx.tokensTotal,
    run,
    location: locationLine(ctx, altitude),
    prompt: prompt.text,
    promptAction: prompt.action,
    lift: liftProgress(ctx),
  };
}

function locationLine(
  ctx: GameHudContext,
  altitude: number,
): { name: string; badge: PisteDifficulty | null; hint: string } {
  const { state, definition } = ctx;
  const alt = `${altitude.toLocaleString('en-US')} m`;
  if (state.transport.status !== 'RIDING') {
    const lift = definition.lifts.find((l) => l.id === state.transport.liftId);
    return { name: lift?.name ?? 'Teleférico', badge: null, hint: alt };
  }
  const tracking = state.piste;
  const id = tracking.insideKnownPiste ? tracking.currentPisteId : null;
  const piste = pisteById(definition, id);
  if (piste) {
    return {
      name: piste.name,
      badge: piste.difficulty,
      hint: `${alt} · passe pelo portal de largada para cronometrar`,
    };
  }
  const near = pisteById(definition, tracking.nearestPisteId);
  if (near && tracking.distanceFromCenterline < 90) {
    return { name: 'Fora de pista', badge: null, hint: `${alt} · perto de ${near.name}` };
  }
  return { name: 'Montanha', badge: null, hint: alt };
}

function promptLine(
  ctx: GameHudContext,
  speed: number,
): { text: string; action: HudTouchAction | null } {
  const { state, definition } = ctx;
  switch (state.transport.status) {
    case 'LIFT_BOARDING':
      return { text: 'Embarcando… segure firme!', action: null };
    case 'ON_LIFT':
      // Touch has no G/H: its one context button skips the ride.
      return ctx.inputDevice === 'touch'
        ? { text: 'Pular para o topo', action: 'liftSkip' }
        : {
            text: `G  ${state.transport.speedScale > 1 ? 'velocidade normal' : 'acelerar'}   ·   H  pular para o topo`,
            action: 'liftSkip',
          };
    case 'DISEMBARKING':
      return { text: '', action: null };
    case 'RIDING':
      break;
  }
  if (state.player.condition === 'FALLEN') return { text: 'Caiu! Levantando…', action: null };
  const pos = state.player.position;
  for (const lift of definition.lifts) {
    const zone = definition.regions.find((r) => r.id === lift.boardingRegionId);
    if (!zone || !regionContains(zone, pos.x, pos.z)) continue;
    return speed < BOARD_SPEED_MS
      ? {
          text: interactLine({ kind: 'pickup', subject: lift.name }, ctx.inputDevice),
          action: 'interact',
        }
      : { text: brakeLine(lift.name, ctx.inputDevice), action: null };
  }
  if (ctx.interactOffer) {
    return { text: interactLine(ctx.interactOffer, ctx.inputDevice), action: 'interact' };
  }
  return { text: '', action: null };
}

/** An offer, worded for the device: the key, the pad button, or the short
 *  verb (on touch the context button itself stands for the press). */
function interactLine(offer: InteractOffer, device: InputDevice): string {
  const press = device === 'keyboard' ? 'Aperte F' : 'Aperte Y';
  const short = device === 'touch';
  switch (offer.kind) {
    case 'pickup': {
      const what = offer.subject ?? '';
      return short ? `Pegar o ${what}` : `${press} para pegar o ${what}`;
    }
    case 'lesson': {
      const who = offer.subject ?? '';
      return short ? `Ter aula com ${who}` : `${press} para ter aula com ${who}`;
    }
    case 'lesson-repeat': {
      const who = offer.subject ?? '';
      return short ? `Repetir a aula com ${who}` : `${press} para repetir a aula com ${who}`;
    }
    case 'lodge':
      return short ? 'Entrar no alojamento' : `${press} para entrar no alojamento`;
    case 'guide':
      return short ? 'Falar com o guia de heliski' : `${press} para falar com o guia de heliski`;
  }
}

/** How to leave the lift queue behind, per device, to board the lift. */
function brakeLine(liftName: string, device: InputDevice): string {
  const how =
    device === 'keyboard' ? 'Freie (Shift)' : device === 'gamepad' ? 'Freie (B)' : 'Puxe para trás';
  return `${how} para embarcar no ${liftName}`;
}

function liftProgress(ctx: GameHudContext): GameHudModel['lift'] {
  const { state, definition } = ctx;
  // LiftSystem publishes the arc progress itself — no projection here.
  if (state.transport.status !== 'ON_LIFT' || state.transport.rideProgress === null) return null;
  const lift = definition.lifts.find((l) => l.id === state.transport.liftId);
  if (!lift) return null;
  const { left, right } = lift.exitChoices ?? {};
  const sides = [left ? `◀ ${left.label}` : '', right ? `${right.label} ▶` : ''].filter(Boolean);
  return {
    name: lift.name,
    progress: state.transport.rideProgress,
    // Side exits: lean that way while getting off the chair.
    exits: sides.length > 0 ? `Ao descer, incline: ${sides.join(' · ')}` : '',
  };
}
