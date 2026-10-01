import { describe, expect, it } from 'vitest';
import { RiderPresentation, type RiderFrameInput } from './riderPresentation';
import { testPlayerState } from '../../../tests/helpers/testPlayerState';
import type { PlayerState } from '../../simulation/state/PlayerState';

const INPUT: RiderFrameInput = { brake: 0, tuck: 0, skatePulse: 0, steer: 0 };
const DT = 1 / 60;

/** Grounded rider sliding along −Z at `speed` (boardForward default −Z). */
function riding(speed = 10, overrides: Partial<PlayerState> = {}): PlayerState {
  return testPlayerState({ grounded: true, velocity: { x: 0, y: 0, z: -speed }, ...overrides });
}

describe('RiderPresentation — riding switch (hysteresis)', () => {
  it('moving backwards along the board flips to switch after the blend builds', () => {
    const pres = new RiderPresentation();
    const p = riding(10); // along ≈ +1 (forwards): stays regular
    pres.frame(p, p, false, INPUT, DT);
    expect(pres.frame(p, p, false, INPUT, DT).switchBlend).toBeLessThan(0.5);

    const backwards = riding(10, { velocity: { x: 0, y: 0, z: 10 } }); // along ≈ −1
    let frame = pres.frame(backwards, backwards, false, INPUT, DT);
    for (let i = 0; i < 120; i++) frame = pres.frame(backwards, backwards, false, INPUT, DT);
    expect(frame.switchBlend).toBeGreaterThan(0.5);
    expect(frame.switchBlend).toBeGreaterThan(0.95);
    // the rider stays planted on the board (the body shows switch, the
    // frame is not turned around) and the anim input carries the blend
    expect(frame.rot.yawRad).toBe(0);
    expect(frame.anim.switchBlend).toBeCloseTo(frame.switchBlend, 6);
  });

  it('the dead band keeps the current stance (no flicker through sideways)', () => {
    const pres = new RiderPresentation();
    const backwards = riding(10, { velocity: { x: 0, y: 0, z: 10 } });
    let frame = pres.frame(backwards, backwards, false, INPUT, DT);
    for (let i = 0; i < 120; i++) frame = pres.frame(backwards, backwards, false, INPUT, DT);
    expect(frame.switchBlend).toBeGreaterThan(0.5);

    // sideways (along ≈ 0, inside the −0.6..0.2 band): stays switch
    const sideways = riding(10, { velocity: { x: 10, y: 0, z: 0 } });
    frame = pres.frame(sideways, sideways, false, INPUT, DT);
    expect(frame.switchBlend).toBeGreaterThan(0.5);
  });

  it('seated and on-foot frames never read as switch', () => {
    const pres = new RiderPresentation();
    const backwards = riding(10, { velocity: { x: 0, y: 0, z: 10 } });
    let frame = pres.frame(backwards, backwards, false, INPUT, DT);
    for (let i = 0; i < 120; i++) frame = pres.frame(backwards, backwards, false, INPUT, DT);
    expect(frame.switchBlend).toBeGreaterThan(0.5);

    for (let i = 0; i < 60; i++) frame = pres.frame(backwards, backwards, true, INPUT, DT);
    expect(frame.switchBlend).toBeLessThan(0.5);
    const onFoot = riding(10, { onFoot: true, velocity: { x: 0, y: 0, z: 10 } });
    for (let i = 0; i < 60; i++) frame = pres.frame(onFoot, onFoot, false, INPUT, DT);
    expect(frame.switchBlend).toBeLessThan(0.5);
  });
});

describe('RiderPresentation — trick rotations and boardslide', () => {
  it('spin and flip pass through as local yaw (negated) and pitch', () => {
    const pres = new RiderPresentation();
    const p = riding(10, { trickSpinRad: 1.2, trickFlipRad: -0.8 });
    const frame = pres.frame(p, p, false, INPUT, DT);
    expect(frame.rot.yawRad).toBeCloseTo(-1.2, 5);
    expect(frame.rot.pitchRad).toBeCloseTo(-0.8, 5);
  });

  it('on a jib the boardslide yaw eases in, and out after the box', () => {
    const pres = new RiderPresentation();
    const onBox = riding(10, { jibSec: 0.5 });
    let frame = pres.frame(onBox, onBox, false, INPUT, DT);
    for (let i = 0; i < 240; i++) frame = pres.frame(onBox, onBox, false, INPUT, DT);
    expect(frame.rot.slideYawRad).toBeGreaterThan((Math.PI / 2) * 0.95);

    const offBox = riding(10);
    for (let i = 0; i < 240; i++) frame = pres.frame(offBox, offBox, false, INPUT, DT);
    expect(frame.rot.slideYawRad).toBe(0);
  });
});

describe('RiderPresentation — fall side and landing pulse', () => {
  it('the fall tick samples the caught edge; later ticks keep it', () => {
    const pres = new RiderPresentation();
    const before = riding(10, { condition: 'RIDING' });
    before.board.edgeAngleDeg = 12; // toe edge caught
    const down = riding(10, { condition: 'FALLEN' });
    down.board.edgeAngleDeg = 0;
    let frame = pres.frame(before, down, false, INPUT, DT);
    expect(frame.anim.fallSide).toBe('toe');
    frame = pres.frame(down, down, false, INPUT, DT);
    expect(frame.anim.fallSide).toBe('toe');

    const heelBefore = riding(10);
    heelBefore.board.edgeAngleDeg = 2;
    frame = pres.frame(heelBefore, down, false, INPUT, DT);
    expect(frame.anim.fallSide).toBe('heel');
  });

  it('a hard touchdown spikes the landing pulse and it decays to zero', () => {
    const pres = new RiderPresentation();
    const airborne = riding(10, {
      grounded: false,
      airtimeSec: 0.6,
      velocity: { x: 0, y: -7, z: -10 },
    });
    const landed = riding(10);
    let frame = pres.frame(airborne, landed, false, INPUT, DT);
    expect(frame.anim.landing).toBeGreaterThan(0.9);
    for (let i = 0; i < 300; i++) frame = pres.frame(landed, landed, false, INPUT, DT);
    expect(frame.anim.landing).toBe(0);
  });

  it('small hops (short airtime) do not pulse', () => {
    const pres = new RiderPresentation();
    const hop = riding(10, { grounded: false, airtimeSec: 0.1, velocity: { x: 0, y: -7, z: -10 } });
    const frame = pres.frame(hop, riding(10), false, INPUT, DT);
    expect(frame.anim.landing).toBe(0);
  });
});

describe('RiderPresentation — feedback scalars', () => {
  it('walking cadence ignores vertical descent speed', () => {
    const pres = new RiderPresentation();
    const walker = riding(1.2, { onFoot: true, velocity: { x: 0, y: -3, z: -1.2 } });
    expect(pres.frame(walker, walker, false, INPUT, DT).anim.speedMs).toBeCloseTo(1.2);
  });

  it('spray needs ground and straps: nothing on foot or airborne', () => {
    const pres = new RiderPresentation();
    const carving = riding(12);
    carving.board.edgeAngleDeg = 35;
    carving.board.edgePressure = 0.8;
    const frame = pres.frame(carving, carving, false, INPUT, DT);
    expect(frame.feedback.sprayStrength).toBeGreaterThan(0.02);
    expect(frame.feedback.sprayCurtain).toBeGreaterThan(0);
    expect(frame.feedback.trailContact).toBe(true);

    const walker = riding(1.2, { onFoot: true });
    const walkFrame = pres.frame(walker, walker, false, INPUT, DT);
    expect(walkFrame.feedback.sprayStrength).toBe(0);
    expect(walkFrame.feedback.trailContact).toBe(false);

    const airborne = riding(12, { grounded: false });
    expect(pres.frame(airborne, airborne, false, INPUT, DT).feedback.sprayStrength).toBe(0);
  });

  it('a sliding body gouges the widest track; seated leaves none', () => {
    const pres = new RiderPresentation();
    const fallen = riding(6, { condition: 'FALLEN' });
    expect(pres.frame(fallen, fallen, false, INPUT, DT).feedback.trailBrake).toBe(1);

    const seated = riding(6);
    const frame = pres.frame(seated, seated, true, INPUT, DT);
    expect(frame.feedback.trailContact).toBe(false);
    expect(frame.feedback.trailBrake).toBe(0);
  });

  it('shake puffs fire only inside the RECOVERING shake window', () => {
    const pres = new RiderPresentation();
    const at = (sec: number) => riding(6, { condition: 'RECOVERING', conditionSec: sec });
    expect(pres.frame(at(0.5), at(0.5), false, INPUT, DT).feedback.shakePuffs).toBe(false);
    expect(pres.frame(at(1.6), at(1.6), false, INPUT, DT).feedback.shakePuffs).toBe(true);
    expect(pres.frame(at(3.5), at(3.5), false, INPUT, DT).feedback.shakePuffs).toBe(false);
  });
});
