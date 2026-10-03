import { describe, expect, it } from 'vitest';
import {
  applyTransportPhase,
  createTransportState,
  type TransportPhaseKind,
  type TransportState,
  type TransportStatus,
} from './TransportState';
import { LiftSystem } from '../mountain/LiftSystem';
import { StubPhysicsWorld } from '../../../tests/helpers/StubPhysicsWorld';
import { testPlayerState } from '../../../tests/helpers/testPlayerState';
import { syntheticMountain } from '../../../tests/helpers/syntheticMountain';
import { FIXED_DT } from '../config';

// --- The renderer's original formulas, verbatim ------------------------------
// The constants moved into the sim (TransportState: BOARD_SKATE_UNTIL,
// BOARD_SIT_FROM, UNLOAD_SEATED_UNTIL); here they stay test-local literals so
// a change to the sim's thresholds cannot silently pass this parity proof.

const OLD_BOARD_SIT_FROM = 0.84;
const OLD_BOARD_SKATE_UNTIL = 0.6;
const OLD_UNLOAD_SEATED_UNTIL = 0.15;

type PhaseStatus = Extract<TransportStatus, 'RIDING' | 'LIFT_BOARDING' | 'ON_LIFT' | 'DISEMBARKING'>;

function oldSeated(status: PhaseStatus, phase: number): boolean {
  return (
    status === 'ON_LIFT' ||
    (status === 'LIFT_BOARDING' && phase > OLD_BOARD_SIT_FROM) ||
    (status === 'DISEMBARKING' && phase < OLD_UNLOAD_SEATED_UNTIL)
  );
}

function oldSkate(status: PhaseStatus, phase: number): number {
  return status === 'LIFT_BOARDING' && phase < OLD_BOARD_SKATE_UNTIL
    ? 1 - (((phase / OLD_BOARD_SKATE_UNTIL) * 2) % 1)
    : 0;
}

// --- The new reading, exactly as the renderer consumes it now ----------------

function stateWith(status: PhaseStatus, phase: number): TransportState {
  const transport = createTransportState();
  transport.status = status;
  transport.phase = phase;
  applyTransportPhase(transport);
  return transport;
}

function newSeated(status: PhaseStatus, transport: TransportState): boolean {
  return status === 'ON_LIFT' || transport.phaseKind === 'seated';
}

function newSkate(transport: TransportState): number {
  return transport.phaseKind === 'skate-in' ? 1 - ((transport.phaseT * 2) % 1) : 0;
}

// -----------------------------------------------------------------------------

const STATUSES: readonly PhaseStatus[] = [
  'RIDING',
  'LIFT_BOARDING',
  'ON_LIFT',
  'DISEMBARKING',
];

describe('transport phase parity (renderer behavior preserved exactly)', () => {
  it('dense sweep 0→1: identical seated booleans, skate factors equal to the last bit', () => {
    let seatedMismatches = 0;
    let maxSkateDeviation = 0;
    let samples = 0;
    const check = (status: PhaseStatus, phase: number): void => {
      const transport = stateWith(status, phase);
      if (oldSeated(status, phase) !== newSeated(status, transport)) seatedMismatches++;
      maxSkateDeviation = Math.max(
        maxSkateDeviation,
        Math.abs(oldSkate(status, phase) - newSkate(transport)),
      );
      samples++;
    };
    for (const status of STATUSES) {
      // Even grid — lands exactly on the old thresholds 0.15, 0.6 and 0.84.
      for (let i = 0; i <= 1000; i++) check(status, i / 1000);
      // Off-grid values, so a boundary fudge can't hide between the samples.
      for (let i = 0; i <= 1000; i++) check(status, (i * 0.0010007) % 1);
    }
    expect(samples).toBe(STATUSES.length * 2002);
    expect(seatedMismatches).toBe(0);
    expect(maxSkateDeviation).toBe(0);
  });
});

describe('phaseKind boundaries (the windows the sim now owns)', () => {
  it('LIFT_BOARDING: skate-in below 0.6, step-on 0.6..0.84 inclusive, seated above 0.84', () => {
    // The original renderer sat the rider strictly ABOVE 0.84 (`phase > 0.84`),
    // so step-on keeps the closed right endpoint at 0.84 — that inclusive
    // choice is what makes the parity sweep bit-exact at the threshold.
    expect(stateWith('LIFT_BOARDING', 0.599).phaseKind).toBe('skate-in');
    expect(stateWith('LIFT_BOARDING', 0.6).phaseKind).toBe('step-on');
    expect(stateWith('LIFT_BOARDING', 0.839).phaseKind).toBe('step-on');
    expect(stateWith('LIFT_BOARDING', 0.84).phaseKind).toBe('step-on');
    expect(stateWith('LIFT_BOARDING', 0.8401).phaseKind).toBe('seated');
    expect(stateWith('LIFT_BOARDING', 1).phaseKind).toBe('seated');
    expect(newSeated('LIFT_BOARDING', stateWith('LIFT_BOARDING', 0.84))).toBe(false);
    expect(newSeated('LIFT_BOARDING', stateWith('LIFT_BOARDING', 0.8401))).toBe(true);
  });

  it('DISEMBARKING: seated below 0.15, standing from 0.15 on (original `phase < 0.15`)', () => {
    expect(stateWith('DISEMBARKING', 0).phaseKind).toBe('seated');
    expect(stateWith('DISEMBARKING', 0.149).phaseKind).toBe('seated');
    expect(stateWith('DISEMBARKING', 0.15).phaseKind).toBe('standing');
    expect(stateWith('DISEMBARKING', 0.151).phaseKind).toBe('standing');
    expect(stateWith('DISEMBARKING', 1).phaseKind).toBe('standing');
  });

  it('statuses without a boarding/unloading window carry the riding kind', () => {
    for (const status of ['RIDING', 'ON_LIFT'] as const) {
      const transport = stateWith(status, 0);
      expect(transport.phaseKind).toBe('riding');
      expect(transport.phaseT).toBe(0);
    }
  });

  it('phaseT runs 0..1 within each kind’s window', () => {
    expect(stateWith('LIFT_BOARDING', 0).phaseT).toBe(0);
    expect(stateWith('LIFT_BOARDING', 0.3).phaseT).toBeCloseTo(0.5, 12); // half the skate-in
    expect(stateWith('LIFT_BOARDING', 0.72).phaseT).toBeCloseTo(0.5, 12); // half the step-on
    expect(stateWith('LIFT_BOARDING', 1).phaseT).toBe(1);
    expect(stateWith('DISEMBARKING', 0.075).phaseT).toBeCloseTo(0.5, 12); // half seated
    expect(stateWith('DISEMBARKING', 0.575).phaseT).toBeCloseTo(0.5, 12); // half standing
    expect(stateWith('DISEMBARKING', 1).phaseT).toBe(1);
    for (const status of ['LIFT_BOARDING', 'DISEMBARKING'] as const) {
      for (let i = 0; i <= 1000; i++) {
        const t = stateWith(status, i / 1000);
        expect(t.phaseT).toBeGreaterThanOrEqual(0);
        expect(t.phaseT).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('LiftSystem publishes phaseKind/phaseT (end to end)', () => {
  const definition = syntheticMountain();

  function makeSystem() {
    const physics = new StubPhysicsWorld();
    const handle = physics.createBody({
      bodyType: 'dynamic',
      shape: { kind: 'capsule', halfHeight: 0.5, radius: 0.3 },
      position: { x: 0, y: 62, z: 0 },
      lockRotations: true,
    });
    return new LiftSystem(definition, physics, handle);
  }

  const NO_INPUT = {
    interactPressed: false,
    liftSpeedToggle: false,
    liftSkipToTop: false,
  };

  it('boarding walks the skate-in → step-on → seated windows; unload seats then stands', () => {
    const system = makeSystem();
    const player = testPlayerState({
      position: { x: 30, y: 62, z: 0 },
      velocity: { x: 0, y: 0, z: 1 },
      grounded: true,
    });
    let tick = 0;
    system.update(tick++, FIXED_DT, player, { ...NO_INPUT, interactPressed: true });
    expect(system.transport.status).toBe('LIFT_BOARDING');
    expect(system.transport.phase).toBe(0);
    expect(system.transport.phaseKind).toBe('skate-in');
    expect(system.transport.phaseT).toBe(0);

    // 72-tick hold, stand-up window = the last 29 ticks (BOARD_STEP_PHASE 0.4).
    const seen: TransportPhaseKind[] = [];
    for (let elapsed = 1; elapsed <= 71; elapsed++) {
      system.update(tick++, FIXED_DT, player, NO_INPUT);
      seen.push(system.transport.phaseKind);
      expect(system.transport.phaseT).toBeGreaterThanOrEqual(0);
      expect(system.transport.phaseT).toBeLessThanOrEqual(1);
    }
    expect(seen).toContain('skate-in');
    expect(seen).toContain('step-on');
    expect(seen.at(-1)).toBe('seated');

    system.update(tick++, FIXED_DT, player, NO_INPUT);
    expect(system.transport.status).toBe('ON_LIFT');
    expect(system.transport.phaseKind).toBe('riding');

    // Skip to the top: the slide off starts seated (stand-up window) and ends
    // standing, back to riding at the exit.
    system.update(tick++, FIXED_DT, player, { ...NO_INPUT, liftSkipToTop: true });
    expect(system.transport.status).toBe('DISEMBARKING');
    expect(system.transport.phaseKind).toBe('seated');
    let stoodUp = false;
    for (let i = 0; i < 600 && system.transport.status === 'DISEMBARKING'; i++) {
      system.update(tick++, FIXED_DT, player, NO_INPUT);
      expect(system.transport.phaseT).toBeGreaterThanOrEqual(0);
      expect(system.transport.phaseT).toBeLessThanOrEqual(1);
      stoodUp ||= system.transport.phaseKind === 'standing';
    }
    expect(stoodUp).toBe(true);
    expect(system.transport.status).toBe('RIDING');
    expect(system.transport.phaseKind).toBe('riding');
    expect(system.transport.phaseT).toBe(0);
  });
});
