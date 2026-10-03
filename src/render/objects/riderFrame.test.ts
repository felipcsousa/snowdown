import { describe, expect, it } from 'vitest';
import {
  PLAYER_SEAT_SIDE_M,
  bankingFromEdge,
  boardingSkatePulse,
  riderFrame,
  riderSeated,
} from './riderFrame';
import {
  RiderPresentation,
  type RiderFrame as PresFrame,
  type RiderFrameInput,
} from './riderPresentation';
import { createTransportState, type TransportState } from '../../simulation/state/TransportState';
import type { PlayerState } from '../../simulation/state/PlayerState';
import { testPlayerState } from '../../../tests/helpers/testPlayerState';

const INPUT: RiderFrameInput = { brake: 0, tuck: 0, skatePulse: 0, steer: 0 };
const DT = 1 / 60;

function transport(overrides: Partial<TransportState> = {}): TransportState {
  return { ...createTransportState(), ...overrides };
}

/** Fresh presentation frame from the real state machine (deterministic for
 *  fixed inputs) — the plan only ever passes its rot/anim/feedback through. */
function presFor(curr: PlayerState, seated = false): PresFrame {
  return new RiderPresentation().frame(curr, curr, seated, INPUT, DT);
}

/** The applier's seat-right scratch as it looks after a seated frame. */
function seatRightFor(yaw: number) {
  return { x: Math.cos(yaw), y: 0, z: Math.sin(yaw) };
}

describe('riderFrame — seated on the lift', () => {
  const yaw = 0.7;
  const player = testPlayerState({ yaw, position: { x: 10, y: 20, z: 30 } });
  const base = {
    previous: player,
    current: player,
    transport: transport({ status: 'ON_LIFT' }),
    alpha: 1,
    input: undefined,
    seatBlend: 1,
    seatRight: seatRightFor(yaw),
  };

  it('builds the seat frame from the yaw', () => {
    const plan = riderFrame({ ...base, pres: presFor(player, true) });
    expect(plan.seated).toBe(true);
    expect(plan.seat).not.toBeNull();
    // forward = travel direction (sin, 0, −cos), right = across (cos, 0, sin)
    expect(plan.seat!.forward.x).toBe(Math.sin(yaw));
    expect(plan.seat!.forward.y).toBe(0);
    expect(plan.seat!.forward.z).toBe(-Math.cos(yaw));
    expect(plan.seat!.right.x).toBe(Math.cos(yaw));
    expect(plan.seat!.right.y).toBe(0);
    expect(plan.seat!.right.z).toBe(Math.sin(yaw));
    expect(plan.seat!.up).toEqual({ x: 0, y: 1, z: 0 });
  });

  it('offsets the pose to the rider’s end of the chair (seatBlend 1) on the seat basis', () => {
    const plan = riderFrame({ ...base, pres: presFor(player, true) });
    expect(plan.seat!.at.x).toBe(10 + Math.cos(yaw) * PLAYER_SEAT_SIDE_M);
    expect(plan.seat!.at.y).toBe(20);
    expect(plan.seat!.at.z).toBe(30 + Math.sin(yaw) * PLAYER_SEAT_SIDE_M);
    // settled: drawn at the seat, posed on the seat frame
    expect(plan.pose.position).toBe(plan.seat!.at);
    expect(plan.pose.lateral).toBe(plan.seat!.right);
    expect(plan.pose.up).toBe(plan.seat!.up);
    expect(plan.pose.forward).toBe(plan.seat!.forward);
    // the board never clears the snow on the chair
    expect(plan.clearBoard).toBe(false);
  });

  it('at seatBlend 0 (just sat down) the pose holds the body position, seat basis already', () => {
    const plan = riderFrame({ ...base, seatBlend: 0, pres: presFor(player, true) });
    expect(plan.pose.position).toEqual({ x: 10, y: 20, z: 30 });
    expect(plan.pose.lateral).toBe(plan.seat!.right);
    expect(plan.pose.up).toBe(plan.seat!.up);
    expect(plan.pose.forward).toBe(plan.seat!.forward);
  });

  it('stand-up decay: seatBlend > 0 while no longer seated glides along the kept seat-right scratch', () => {
    // The applier's scratch is deliberately stale here — the plan must build
    // the decaying offset from what it is given, not re-derive from the yaw.
    const plan = riderFrame({
      ...base,
      transport: transport({ status: 'DISEMBARKING', phaseKind: 'standing' }),
      seatBlend: 0.5,
      seatRight: { x: 0, y: 0, z: 1 },
      pres: presFor(player),
    });
    expect(plan.seated).toBe(false);
    expect(plan.seat).toBeNull();
    expect(plan.pose.position.x).toBe(10);
    expect(plan.pose.position.y).toBe(20);
    expect(plan.pose.position.z).toBe(30 + 0.5 * PLAYER_SEAT_SIDE_M);
    // board basis back
    expect(plan.pose.lateral).toBe(player.boardLateral);
    expect(plan.pose.up).toBe(player.boardUp);
    expect(plan.pose.forward).toBe(player.boardForward);
  });

  it('riderSeated matches the published transport meaning', () => {
    expect(riderSeated(transport({ status: 'ON_LIFT' }))).toBe(true);
    expect(riderSeated(transport({ status: 'LIFT_BOARDING', phaseKind: 'seated' }))).toBe(true);
    expect(riderSeated(transport({ status: 'DISEMBARKING', phaseKind: 'seated' }))).toBe(true);
    expect(riderSeated(transport({ status: 'LIFT_BOARDING', phaseKind: 'step-on' }))).toBe(false);
    expect(riderSeated(transport({ status: 'DISEMBARKING', phaseKind: 'standing' }))).toBe(false);
    expect(riderSeated(transport())).toBe(false);
  });
});

describe('riderFrame — riding a carve', () => {
  it('poses on the board basis with the edge bank (pinned) and clears the board', () => {
    const player = testPlayerState({ grounded: true, controlAuthority: 0.8 });
    player.board.edgeAngleDeg = 25;
    player.board.edgePressure = 0.7;
    const plan = riderFrame({
      previous: player,
      current: player,
      transport: transport(),
      alpha: 1,
      input: undefined,
      pres: presFor(player),
      seatBlend: 0,
      seatRight: { x: 1, y: 0, z: 0 },
    });
    expect(plan.seated).toBe(false);
    expect(plan.seat).toBeNull();
    // board frame passthrough — the same objects today's setPose call got
    expect(plan.pose.lateral).toBe(player.boardLateral);
    expect(plan.pose.up).toBe(player.boardUp);
    expect(plan.pose.forward).toBe(player.boardForward);
    // leanRad = bankingFromEdge(edge * authority, grounded): 25° × 0.8 = 20°
    expect(plan.pose.leanRad).toBe(bankingFromEdge(25 * 0.8, true));
    expect(plan.pose.leanRad).toBeCloseTo(-0.288, 12);
    expect(plan.pose.edgePressure).toBe(0.7);
    expect(plan.pose.speed).toBe(Math.hypot(0, 0, -10));
    expect(plan.pose.grounded).toBe(true);
    expect(plan.pose.controlAuthority).toBe(0.8);
    expect(plan.pose.drive).toBeUndefined();
    expect(plan.onFoot).toBe(false);
    expect(plan.clearBoard).toBe(true);
  });

  it('a fallen rider (authority 0) flattens the bank onto the snow', () => {
    const player = testPlayerState({ grounded: true, controlAuthority: 0 });
    player.board.edgeAngleDeg = 50;
    const plan = riderFrame({
      previous: player,
      current: player,
      transport: transport(),
      alpha: 1,
      input: undefined,
      pres: presFor(player),
      seatBlend: 0,
      seatRight: { x: 1, y: 0, z: 0 },
    });
    expect(plan.pose.leanRad).toBeCloseTo(0, 15);
    expect(plan.pose.leanRad).toBe(bankingFromEdge(50 * 0, true));
  });
});

describe('riderFrame — rotations, application order is the contract', () => {
  it('passes pres.rot through verbatim, fields listed in application order', () => {
    const player = testPlayerState();
    const pres = presFor(player);
    const rot = {
      yawRad: 1.1,
      pitchRad: -0.4,
      slideYawRad: 0.7,
      fallSpinRad: 2,
      fallRollRad: 0.9,
    };
    const plan = riderFrame({
      previous: player,
      current: player,
      transport: transport(),
      alpha: 1,
      input: undefined,
      pres: { ...pres, rot },
      seatBlend: 0,
      seatRight: { x: 1, y: 0, z: 0 },
    });
    // the applier walks exactly this order: rotateY(yaw !== 0) →
    // rotateX(pitch !== 0) → rotateY(slide > 0) → rotateY(spin !== 0) →
    // applyTumbleRoll(roll !== 0)
    expect(Object.keys(plan.rot)).toEqual([
      'yawRad',
      'pitchRad',
      'slideYawRad',
      'fallSpinRad',
      'fallRollRad',
    ]);
    expect(plan.rot).toBe(rot);
    expect(plan.rot.yawRad).toBe(1.1);
    expect(plan.rot.pitchRad).toBe(-0.4);
    expect(plan.rot.slideYawRad).toBe(0.7);
    expect(plan.rot.fallSpinRad).toBe(2);
    expect(plan.rot.fallRollRad).toBe(0.9);
  });

  it('anim and feedback pass through, and the drive input reaches setPose verbatim', () => {
    const player = testPlayerState();
    const pres = presFor(player);
    const drive = { brake: 0.5, skate: 0.25, tuck: 0.1, steer: -0.3, fore: 0.2 };
    const plan = riderFrame({
      previous: player,
      current: player,
      transport: transport(),
      alpha: 1,
      input: drive,
      pres,
      seatBlend: 0,
      seatRight: { x: 1, y: 0, z: 0 },
    });
    expect(plan.anim).toBe(pres.anim);
    expect(plan.feedback).toBe(pres.feedback);
    expect(plan.pose.drive).toBe(drive);
  });
});

describe('riderFrame — interpolation', () => {
  it('alpha 0 → previous position, alpha 1 → current, in between → lerp', () => {
    const previous = testPlayerState({ position: { x: 1, y: 2, z: 3 } });
    const current = testPlayerState({ position: { x: 5, y: 6, z: 7 } });
    const base = {
      previous,
      current,
      transport: transport(),
      input: undefined,
      pres: presFor(current),
      seatBlend: 0,
      seatRight: { x: 1, y: 0, z: 0 },
    };
    expect(riderFrame({ ...base, alpha: 0 }).pose.position).toEqual({ x: 1, y: 2, z: 3 });
    expect(riderFrame({ ...base, alpha: 1 }).pose.position).toEqual({ x: 5, y: 6, z: 7 });
    expect(riderFrame({ ...base, alpha: 0.25 }).pose.position).toEqual({ x: 2, y: 3, z: 4 });
  });
});

describe('boardingSkatePulse', () => {
  it('sawtooths 1→0 over the skate-in window, zero in every other phase', () => {
    expect(boardingSkatePulse(transport({ phaseKind: 'skate-in', phaseT: 0 }))).toBe(1);
    expect(boardingSkatePulse(transport({ phaseKind: 'skate-in', phaseT: 0.25 }))).toBe(0.5);
    expect(boardingSkatePulse(transport({ phaseKind: 'skate-in', phaseT: 0.5 }))).toBe(1);
    expect(boardingSkatePulse(transport({ phaseKind: 'skate-in', phaseT: 0.99 }))).toBeCloseTo(
      0.02,
      12,
    );
    for (const kind of ['step-on', 'seated', 'standing', 'riding'] as const) {
      expect(boardingSkatePulse(transport({ phaseKind: kind, phaseT: 0.42 }))).toBe(0);
    }
  });
});

describe('bankingFromEdge', () => {
  it('full bank at 50°, negative on the +X rail, damped to 0.4 off the snow', () => {
    expect(bankingFromEdge(50, true)).toBe(-0.72);
    expect(bankingFromEdge(-50, true)).toBe(0.72);
    expect(bankingFromEdge(60, true)).toBe(-0.72); // clamped
    expect(bankingFromEdge(25, true)).toBeCloseTo(-0.36, 12);
    expect(bankingFromEdge(50, false)).toBeCloseTo(-0.288, 12);
    expect(bankingFromEdge(0, true)).toBeCloseTo(0, 15);
  });
});
