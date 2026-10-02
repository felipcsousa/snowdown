import type { DebugRow } from '../diagnostics/DebugOverlay';
import type { MountainSessionData } from '../simulation/session/MountainSession';
import type { SimulationState } from '../simulation/state/SimulationState';
import type { ControlMode } from '../simulation/controls/ControlTypes';
import { classifyEdgeState, type EdgeStateLabel } from '../simulation/tuning/SnowboardTuning';
import { regionContains, type RegionDefinition } from '../simulation/mountain/MountainDefinition';
import { FIXED_DT, SIMULATION_HZ } from '../simulation/config';
import type { HudData } from './Hud';
import { formatRunTime } from '../simulation/format';

/**
 * Pure HUD/debug presentation mapping (P12.1 arch review C2): every rule that
 * turns simulation + session + perf state into the strings the HUD, prompt
 * and debug overlay display lives HERE — no DOM, no game boot needed to test
 * it. The interface is the test surface; Hud/DebugOverlay stay dumb views.
 */
export interface HudViewContext {
  state: Readonly<SimulationState>;
  session: Readonly<MountainSessionData>;
  perf: {
    fps: number;
    frameMsAvg: number;
    frameMsMax: number;
    lastSimSteps: number;
    lastSimMs: number;
  };
  clock: { alpha: number; accumulatorSec: number };
  controlMode: ControlMode;
  assistTurnStabilization: number;
  /** Boarding zones of all lifts, resolved once at start (prompt rule). */
  boardingZones: readonly RegionDefinition[];
  renderInfo: { calls: number; triangles: number; geometries?: number; textures?: number };
  sceneryStats?: Record<
    string,
    | { total: number; resident: number; queued: number; evicted: number }
    | { total: number; visible: number; shadowCasters: number }
  >;
  camera: { fovDeg: number; rollDeg: number };
  physicsName: string | null;
  telemetrySamples: number;
  feedbackDescription: string;
  gizmosDescription: string;
}

/** Per-frame edge classification shared by the HUD line and the debug row. */
export function edgeLabelOf(player: {
  grounded: boolean;
  velocity: { x: number; y: number; z: number };
  board: { edgeAngleDeg: number; slipAngleDeg: number; skidRatio: number };
}): EdgeStateLabel {
  return classifyEdgeState(
    player.grounded,
    Math.hypot(player.velocity.x, player.velocity.z),
    Math.abs(player.board.edgeAngleDeg),
    player.board.slipAngleDeg,
    player.board.skidRatio,
  );
}

/** Contextual center-bottom prompt (boarding, lift ride). Empty = hidden. */
export function runPrompt(ctx: HudViewContext): string {
  const state = ctx.state;
  switch (state.transport.status) {
    case 'LIFT_BOARDING':
      return 'CHAIRLIFT · boarding…';
    case 'ON_LIFT':
      return `CHAIRLIFT · ${state.transport.speedScale}x · G speed · H skip to top`;
    case 'DISEMBARKING':
      return '';
    case 'RIDING': {
      const p = state.player.position;
      const inZone = ctx.boardingZones.some((zone) => regionContains(zone, p.x, p.z));
      return inZone ? 'CHAIRLIFT · press F to board' : '';
    }
  }
}

export function buildHudData(ctx: HudViewContext): HudData {
  const state = ctx.state;
  const p = state.player;
  const run = state.run;
  // Single run-time definition (P12.1 B): ridden ticks × fixedDt — the
  // same value RunStats.timeSec carries and the result overlay shows
  // (transport ticks never count; aborted runs show no time).
  const runSec =
    run.status === 'RUNNING' || run.status === 'FINISHED' ? run.elapsedTicks * FIXED_DT : 0;
  const pisteLine = state.piste.insideKnownPiste
    ? `${state.piste.currentPisteId?.toUpperCase()} · ${state.piste.distanceFromCenterline.toFixed(0)} m`
    : state.piste.nearestPisteId
      ? `OFF-PISTE · near ${state.piste.nearestPisteId.toUpperCase()} · ${state.piste.distanceFromCenterline.toFixed(0)} m`
      : 'OFF-PISTE';
  const runLine =
    run.status === 'IDLE'
      ? '—'
      : run.status === 'ABORTED'
        ? `#${run.index} · interrompida (lift)`
        : `#${run.index} · ${formatRunTime(runSec)}${run.status === 'FINISHED' ? ' ✓' : ''}`;
  const edge = edgeLabelOf(p);
  return {
    fps: ctx.perf.fps,
    tick: state.tick,
    elapsedSec: state.tick * FIXED_DT,
    fixedDtMs: FIXED_DT * 1000,
    accumulatorMs: ctx.clock.accumulatorSec * 1000,
    alpha: ctx.clock.alpha,
    position: p.position,
    speedKmh: Math.hypot(p.velocity.x, p.velocity.y, p.velocity.z) * 3.6,
    grounded: p.grounded,
    edgeState: edge.label,
    edgeStateTone: edge.tone,
    condition: p.condition,
    conditionTone: (p.condition === 'RIDING'
      ? 'good'
      : p.condition === 'RECOVERING'
        ? 'warn'
        : 'bad') as HudData['conditionTone'],
    mode: ctx.controlMode,
    pisteLine,
    runLine,
    prompt: runPrompt(ctx),
  };
}

export function buildDebugRows(ctx: HudViewContext): DebugRow[] {
  const state = ctx.state;
  const p = state.player;
  const speed = Math.hypot(p.velocity.x, p.velocity.y, p.velocity.z);
  const fmtVec = (v: { x: number; y: number; z: number }) =>
    `${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)}`;
  const session = ctx.session;
  const edge = edgeLabelOf(p);

  return [
    ...(ctx.renderInfo.geometries === undefined
      ? []
      : [
          {
            label: 'GPU resources',
            value: `${ctx.renderInfo.geometries} geometries · ${ctx.renderInfo.textures ?? 0} textures`,
          },
        ]),
    ...Object.entries(ctx.sceneryStats ?? {}).map(([name, stats]) => ({
      label:
        name === 'forest'
          ? 'Forest chunks'
          : name === 'village'
            ? 'Village regions'
            : name === 'farRanges'
              ? 'Far range tiles'
              : 'Snowgun chunks',
      value:
        'resident' in stats
          ? `${stats.resident}/${stats.total} resident · ${stats.queued} queued · ${stats.evicted} retired`
          : `${stats.visible}/${stats.total} visible · ${stats.shadowCasters} casting`,
    })),
    { label: 'FPS', value: `${ctx.perf.fps}` },
    {
      label: 'FRAME TIME',
      value: `avg ${ctx.perf.frameMsAvg.toFixed(2)}ms / max ${ctx.perf.frameMsMax.toFixed(2)}ms`,
    },
    {
      label: 'TICK',
      value: `${state.tick} @ ${SIMULATION_HZ} Hz`,
    },
    {
      label: 'STEPS/FRAME',
      value: `${ctx.perf.lastSimSteps} (${ctx.perf.lastSimMs.toFixed(2)}ms)`,
    },
    { label: 'EDGE STATE', value: edge.label, tone: edge.tone },
    {
      label: 'MODE',
      value: `${ctx.controlMode.toUpperCase()} · stab ${ctx.assistTurnStabilization.toFixed(2)}`,
    },
    {
      label: 'RUN',
      value: `${state.run.status} #${state.run.index} · ${state.run.elapsedTicks} ticks`,
    },
    {
      label: 'PISTE',
      value: `${state.piste.currentPisteId ?? 'off-piste'} · near ${state.piste.nearestPisteId ?? '—'} · ${Number.isFinite(state.piste.distanceFromCenterline) ? state.piste.distanceFromCenterline.toFixed(1) + ' m' : '∞'}`,
    },
    {
      label: 'TRANSPORT',
      value: `${state.transport.status}${state.transport.liftId ? ` · ${state.transport.liftId}` : ''} · ${state.transport.speedScale}x`,
    },
    {
      label: 'SESSION',
      value: `${session.runs.length} runs · ${session.liftsTaken.length} lifts · F2 debug map`,
    },
    {
      label: 'CAM',
      value: `${ctx.camera.fovDeg.toFixed(1)}° fov · roll ${ctx.camera.rollDeg.toFixed(1)}°`,
    },
    { label: 'FEEDBACK', value: ctx.feedbackDescription },
    { label: 'VEL (m/s)', value: fmtVec(p.velocity) },
    { label: 'SPEED', value: `${(speed * 3.6).toFixed(1)} km/h (${speed.toFixed(2)} m/s)` },
    {
      label: 'BOARD HEAD',
      value: `${p.board.boardHeadingDeg.toFixed(0)}°`,
    },
    {
      label: 'VEL HEAD',
      value: `${p.board.velocityHeadingDeg.toFixed(0)}°`,
    },
    { label: 'SLIP', value: `${p.board.slipAngleDeg.toFixed(1)}°` },
    { label: 'GROUNDED', value: p.grounded ? 'sim' : 'não' },
    { label: 'RIDER', value: `${p.condition} · authority ${p.controlAuthority.toFixed(2)}` },
    { label: 'ROUGHNESS', value: p.surfaceRoughness.toFixed(2) },
    { label: 'SKATE CD', value: `${p.skateCooldownSec.toFixed(2)} s` },
    { label: 'GND NORMAL', value: fmtVec(p.groundNormal) },
    { label: 'GND POINT', value: fmtVec(p.groundPoint) },
    {
      label: 'DIST GND',
      value: Number.isFinite(p.distanceFromGround) ? `${p.distanceFromGround.toFixed(2)} m` : '∞',
    },
    { label: 'SLOPE', value: `${p.slopeAngleDeg.toFixed(1)}°` },
    {
      label: 'EDGE',
      value: `${p.board.edgeSide} ${p.board.edgeAngleDeg.toFixed(1)}° · pressão ${p.board.edgePressure.toFixed(2)}`,
    },
    { label: 'GRIP', value: `${p.board.grip.toFixed(2)}` },
    { label: 'SKID RATIO', value: p.board.skidRatio.toFixed(2) },
    {
      label: 'TURN RADIUS',
      value: p.board.turnRadius > 0 ? `${p.board.turnRadius.toFixed(1)} m` : '—',
    },
    { label: 'AIRTIME', value: `${p.airtimeSec.toFixed(2)} s` },
    { label: 'TELEMETRY', value: `${ctx.telemetrySamples} amostras · F9 exporta JSON` },
    { label: 'GIZMOS', value: `F4 · ${ctx.gizmosDescription}` },
    {
      label: 'RENDER',
      value: `${ctx.renderInfo.calls} calls · ${ctx.renderInfo.triangles} tris · ${ctx.physicsName ?? '—'}`,
    },
  ];
}
