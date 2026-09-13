import { describe, expect, it } from 'vitest';
import { TelemetryRecorder } from './TelemetryRecorder';
import type { SimulationState } from '../state/SimulationState';
import { createPisteTracking } from '../mountain/PisteTrackingSystem';
import { createTransportState } from '../state/TransportState';
import { createRunState } from '../state/RunState';

function fakeState(
  tick: number,
  overrides: Partial<SimulationState['player']> = {},
): SimulationState {
  return {
    tick,
    player: {
      position: { x: 0, y: 0.8, z: 0 },
      velocity: { x: 1, y: 0, z: 2 },
      yaw: 0,
      grounded: true,
      board: {
        edgeSide: 'toe',
        edgeAngleDeg: 5,
        edgePressure: 0.4,
        grip: 0.8,
        skidRatio: 0.25,
        turnRadius: 12,
        boardHeadingDeg: 10,
        velocityHeadingDeg: 17,
        slipAngleDeg: 7,
      },
      groundNormal: { x: 0, y: 1, z: 0 },
      groundPoint: { x: 0, y: 0, z: 0 },
      distanceFromGround: 0,
      slopeAngleDeg: 10,
      airtimeSec: 0,
      boardForward: { x: 0, y: 0, z: -1 },
      boardLateral: { x: 1, y: 0, z: 0 },
      boardUp: { x: 0, y: 1, z: 0 },
      ...overrides,
    },
    run: createRunState(),
    piste: createPisteTracking(),
    transport: createTransportState(),
  };
}

describe('TelemetryRecorder', () => {
  it('registra o contrato v3 { …v2, x, z }', () => {
    const recorder = new TelemetryRecorder({ scenario: 'test', seed: 7 });
    recorder.record(fakeState(1));
    recorder.record(fakeState(2, { grounded: false, airtimeSec: 0.1 }));

    expect(recorder.length).toBe(2);
    const [a, b] = recorder.getSamples();
    expect(a).toEqual({
      tick: 1,
      speed: Math.hypot(1, 0, 2),
      edgeAngle: 5,
      skidRatio: 0.25,
      slopeAngle: 10,
      grounded: true,
      slipAngle: 7,
      grip: 0.8,
      boardHeading: 10,
      x: 0,
      z: 0,
    });
    expect(b!.grounded).toBe(false);
  });

  it('respeita everyNTicks', () => {
    const recorder = new TelemetryRecorder({ everyNTicks: 3 });
    for (let tick = 1; tick <= 9; tick++) recorder.record(fakeState(tick));
    expect(recorder.getSamples().map((s) => s.tick)).toEqual([1, 4, 7]);
  });

  it('maxSamples descarta as amostras mais antigas', () => {
    const recorder = new TelemetryRecorder({ maxSamples: 10 });
    for (let tick = 1; tick <= 30; tick++) recorder.record(fakeState(tick));
    expect(recorder.length).toBe(5);
    expect(recorder.getSamples()[0]!.tick).toBe(26);
    expect(recorder.getSamples()[4]!.tick).toBe(30);
  });

  it('toJSON produz export v3 parseável com metadados', () => {
    const recorder = new TelemetryRecorder({ scenario: 'slope-test', seed: 42, hz: 60 });
    recorder.record(fakeState(1));
    const parsed = JSON.parse(recorder.toJSON()) as Record<string, unknown> & {
      samples: unknown[];
    };
    expect(parsed.format).toBe('snowdown-telemetry');
    expect(parsed.version).toBe(3);
    expect(parsed.scenario).toBe('slope-test');
    expect(parsed.seed).toBe(42);
    expect(parsed.hz).toBe(60);
    expect(parsed.sampleCount).toBe(1);
    expect(parsed.samples).toHaveLength(1);
  });

  it('clear() zera a série', () => {
    const recorder = new TelemetryRecorder();
    recorder.record(fakeState(1));
    recorder.clear();
    expect(recorder.length).toBe(0);
  });
});
