import { describe, expect, it } from 'vitest';
import {
  applyTransportPhase,
  createTransportState,
  type TransportState,
} from '../../simulation/state/TransportState';
import { LiftAnimClock, SIT_SEC, STAND_SEC } from './liftAnim';

const DT = 1 / 60;

function transport(over: Partial<TransportState>): TransportState {
  const t = { ...createTransportState(), ...over };
  if (over.phaseKind === undefined) applyTransportPhase(t);
  return t;
}

describe('LiftAnimClock', () => {
  it('riding the board plays neither chair clip', () => {
    expect(new LiftAnimClock().update(transport({}), DT)).toBeNull();
    expect(
      new LiftAnimClock().update(transport({ status: 'LIFT_BOARDING', phase: 0.3 }), DT),
    ).toBeNull();
  });

  it('waits at the loading line through the step-on window', () => {
    const clock = new LiftAnimClock();
    const lift = clock.update(transport({ status: 'LIFT_BOARDING', phase: 0.72 }), DT);
    expect(lift?.kind).toBe('wait');
    expect(lift?.t).toBeCloseTo(0.5, 6);
  });

  it('the sit starts with the seat and carries on into the ride', () => {
    const clock = new LiftAnimClock();
    const boarding = transport({ status: 'LIFT_BOARDING', phase: 0.9 });
    let lift = clock.update(boarding, DT);
    expect(lift).toMatchObject({ kind: 'sit' });
    const riding = transport({ status: 'ON_LIFT' });
    let last = lift!.t;
    let frames = 1;
    for (; frames < 200; frames++) {
      lift = clock.update(riding, DT);
      if (!lift) break;
      expect(lift.kind).toBe('sit');
      expect(lift.t).toBeGreaterThan(last);
      last = lift.t;
    }
    // Settled after SIT_SEC, whichever status the frames fell in.
    expect(frames * DT).toBeCloseTo(SIT_SEC, 1);
    expect(clock.update(riding, DT)).toBeNull();
  });

  it('a ride that did not start with a sit (dev skip, reload) just sits', () => {
    expect(new LiftAnimClock().update(transport({ status: 'ON_LIFT' }), DT)).toBeNull();
  });

  it('gets ready as the top comes, then stands for STAND_SEC and hands back', () => {
    const clock = new LiftAnimClock();
    expect(clock.update(transport({ status: 'ON_LIFT', arrival: 0.4 }), DT)).toEqual({
      kind: 'ready',
      t: 0.4,
    });
    const off = transport({ status: 'DISEMBARKING', phase: 0.05 });
    let frames = 0;
    let lift = clock.update(off, DT);
    while (lift) {
      expect(lift.kind).toBe('stand');
      frames++;
      lift = clock.update(off, DT);
    }
    expect(frames * DT).toBeCloseTo(STAND_SEC, 1);
    // Back on the board: the next ride starts clean.
    expect(clock.update(transport({}), DT)).toBeNull();
    expect(clock.update(off, DT)).toMatchObject({ kind: 'stand' });
  });
});
