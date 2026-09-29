import { describe, expect, it } from 'vitest';
import {
  buildDebugRows,
  buildHudData,
  edgeLabelOf,
  runPrompt,
  type HudViewContext,
} from './hudViewModel';
import { createSimulationState } from '../simulation/state/SimulationState';
import { FIXED_DT } from '../simulation/config';
import type { RegionDefinition } from '../simulation/mountain/MountainDefinition';
import { formatKm, formatRunTime } from '../simulation/format';

const BOARDING: RegionDefinition = {
  id: 'board-main',
  kind: 'lift-boarding',
  position: { x: 30, y: 60, z: 0 },
  radius: 12,
};

function makeContext(overrides: Partial<HudViewContext> = {}): HudViewContext {
  const state = createSimulationState({ x: 0, y: 500, z: -2 });
  return {
    state,
    session: {
      runs: [],
      liftsTaken: [],
      totalDistance: 0,
      totalVertical: 0,
      totalAirTime: 0,
      totalFalls: 0,
    },
    perf: { fps: 120, frameMsAvg: 8.3, frameMsMax: 12.5, lastSimSteps: 1, lastSimMs: 0.4 },
    clock: { alpha: 0.5, accumulatorSec: FIXED_DT / 2 },
    controlMode: 'simple',
    assistTurnStabilization: 0.25,
    boardingZones: [BOARDING],
    renderInfo: { calls: 42, triangles: 415_000 },
    camera: { fovDeg: 74, rollDeg: 3.2 },
    physicsName: 'rapier',
    telemetrySamples: 1234,
    feedbackDescription: 'vento on · shake on',
    gizmosDescription: 'off (F4 liga)',
    ...overrides,
  };
}

describe('hudViewModel — run line (P12.1 B: tempo único)', () => {
  it('RUNNING mostra tempo = elapsedTicks × fixedDt', () => {
    const ctx = makeContext();
    ctx.state.run.status = 'RUNNING';
    ctx.state.run.index = 1;
    ctx.state.run.elapsedTicks = 90;
    const hud = buildHudData(ctx);
    expect(hud.runLine).toBe(`#1 · ${formatRunTime(90 * FIXED_DT)}`);
    expect(hud.runLine).not.toContain('✓');
  });

  it('FINISHED mostra o mesmo tempo com ✓ (definição única, sem finishTick−startTick)', () => {
    const ctx = makeContext();
    ctx.state.run.status = 'FINISHED';
    ctx.state.run.index = 3;
    ctx.state.run.elapsedTicks = 300;
    ctx.state.run.startTick = 10;
    ctx.state.run.finishTick = 400; // 90 ticks a MAIS que os rideados
    const hud = buildHudData(ctx);
    expect(hud.runLine).toBe(`#3 · ${formatRunTime(300 * FIXED_DT)} ✓`);
  });

  it('ABORTED mostra marcador de interrupção, sem tempo', () => {
    const ctx = makeContext();
    ctx.state.run.status = 'ABORTED';
    ctx.state.run.index = 2;
    ctx.state.run.elapsedTicks = 40; // congelado
    const hud = buildHudData(ctx);
    expect(hud.runLine).toBe('#2 · interrompida (lift)');
  });

  it('IDLE mostra traço', () => {
    expect(buildHudData(makeContext()).runLine).toBe('—');
  });
});

describe('hudViewModel — prompt contextual', () => {
  it('RIDING fora da zona: sem prompt; dentro da zona de embarque: press F', () => {
    const outside = makeContext();
    outside.state.player.position = { x: 0, y: 500, z: -2 };
    expect(runPrompt(outside)).toBe('');

    const inside = makeContext();
    inside.state.player.position = { x: 30, y: 62, z: 2 };
    expect(runPrompt(inside)).toBe('CHAIRLIFT · press F to board');
  });

  it('transporte dono do corpo: prompt de embarque/subida', () => {
    const boarding = makeContext();
    boarding.state.transport.status = 'LIFT_BOARDING';
    expect(runPrompt(boarding)).toContain('boarding');

    const onLift = makeContext();
    onLift.state.transport.status = 'ON_LIFT';
    onLift.state.transport.speedScale = 4;
    expect(runPrompt(onLift)).toContain('4x');
    expect(runPrompt(onLift)).toContain('G speed');
  });
});

describe('hudViewModel — piste line e edge label', () => {
  it('dentro da pista mostra id e distância; off-piste mostra a mais próxima', () => {
    const inside = makeContext();
    inside.state.piste.insideKnownPiste = true;
    inside.state.piste.currentPisteId = 'zorros';
    inside.state.piste.distanceFromCenterline = 7.4;
    expect(buildHudData(inside).pisteLine).toBe('ZORROS · 7 m');

    const off = makeContext();
    off.state.piste.insideKnownPiste = false;
    off.state.piste.nearestPisteId = 'mirador';
    off.state.piste.distanceFromCenterline = 62.2;
    expect(buildHudData(off).pisteLine).toContain('OFF-PISTE');
    expect(buildHudData(off).pisteLine).toContain('MIRADOR');
  });

  it('edgeLabel: deslizando reto = GLIDE; edge alto limpo não é skid', () => {
    expect(
      edgeLabelOf({
        grounded: true,
        velocity: { x: 0, y: 0, z: 12 },
        board: { edgeAngleDeg: 5, slipAngleDeg: 2, skidRatio: 0.1 },
      }).label,
    ).toBe('GLIDE');
  });
});

describe('hudViewModel — debug rows', () => {
  it('produz as linhas estáveis (labels-chave presentes, ordem preservada)', () => {
    const rows = buildDebugRows(makeContext());
    const labels = rows.map((row) => row.label);
    for (const expected of ['FPS', 'TICK', 'RUN', 'TRANSPORT', 'SESSION', 'SPEED', 'RENDER']) {
      expect(labels).toContain(expected);
    }
    expect(rows[0]).toEqual({ label: 'FPS', value: '120' });
    expect(rows.at(-1)!.value).toContain('42 calls');
    expect(rows.at(-1)!.value).toContain('rapier');
  });

  it('reflete o estado da run (status ABORTED aparece na linha RUN)', () => {
    const ctx = makeContext();
    ctx.state.run.status = 'ABORTED';
    ctx.state.run.index = 7;
    ctx.state.run.elapsedTicks = 55;
    const runRow = buildDebugRows(ctx).find((row) => row.label === 'RUN')!;
    expect(runRow.value).toBe('ABORTED #7 · 55 ticks');
  });
});

describe('format (ticks → leitura humana)', () => {
  it('formatRunTime: mm:ss.mmm com zero à esquerda; negativos clamparam em 0', () => {
    expect(formatRunTime(0)).toBe('00:00.000');
    expect(formatRunTime(65.4321)).toBe('01:05.432');
    expect(formatRunTime(-5)).toBe('00:00.000');
  });

  it('formatKm: m abaixo de 1000, km acima', () => {
    expect(formatKm(850)).toBe('850 m');
    expect(formatKm(2450)).toBe('2.45 km');
  });
});
