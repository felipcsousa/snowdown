import type { SimulationState } from '../simulation/state/SimulationState';
import {
  pisteById,
  regionContains,
  type MountainDefinition,
  type PisteDifficulty,
} from '../simulation/mountain/MountainDefinition';
import { FIXED_DT } from '../simulation/config';
import { formatSec, type PisteInfo } from '../simulation/game/GameSession';
import type { GameHudModel, MedalTarget } from './GameHud';

/**
 * Pure mapping sim + game session → player HUD (the test surface for the
 * HUD rules: prompts, run card, medal targets, lift progress).
 */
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

  return {
    speedKmh: speed * 3.6,
    score: ctx.score,
    combo: ctx.combo,
    tokensGot: ctx.tokensGot,
    tokensTotal: ctx.tokensTotal,
    run,
    location: locationLine(ctx, altitude),
    prompt: promptLine(ctx, speed),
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

function promptLine(ctx: GameHudContext, speed: number): string {
  const { state, definition } = ctx;
  switch (state.transport.status) {
    case 'LIFT_BOARDING':
      return 'Embarcando… segure firme!';
    case 'ON_LIFT':
      return `G  ${state.transport.speedScale > 1 ? 'velocidade normal' : 'acelerar'}   ·   H  pular para o topo`;
    case 'DISEMBARKING':
      return '';
    case 'RIDING':
      break;
  }
  if (state.player.condition === 'FALLEN') return 'Caiu! Levantando…';
  const pos = state.player.position;
  for (const lift of definition.lifts) {
    const zone = definition.regions.find((r) => r.id === lift.boardingRegionId);
    if (!zone || !regionContains(zone, pos.x, pos.z)) continue;
    return speed < BOARD_SPEED_MS
      ? `Aperte F para pegar o ${lift.name}`
      : `Freie (Shift) para embarcar no ${lift.name}`;
  }
  return '';
}

function liftProgress(ctx: GameHudContext): GameHudModel['lift'] {
  const { state, definition } = ctx;
  if (state.transport.status !== 'ON_LIFT') return null;
  const lift = definition.lifts.find((l) => l.id === state.transport.liftId);
  if (!lift) return null;
  const a = lift.path[0]!;
  const b = lift.path[lift.path.length - 1]!;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const pos = state.player.position;
  const t = ((pos.x - a.x) * dx + (pos.z - a.z) * dz) / (dx * dx + dz * dz);
  return { name: lift.name, progress: Math.min(1, Math.max(0, t)) };
}
