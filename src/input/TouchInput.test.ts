import { describe, expect, it } from 'vitest';
import { TouchInput } from './TouchInput';
import { InputManager } from './InputManager';

describe('TouchInput', () => {
  it('steers sideways, leans forward, brakes backward', () => {
    const touch = new TouchInput(() => 0);
    touch.setSpeed(20);
    touch.setStick(2, -0.4);
    expect(touch.sample()).toMatchObject({ moveRight: 1, brake: 0, skate: false });
    expect(touch.sample().moveForward).toBeCloseTo(-0.4);
    touch.setStick(0, 0.7);
    const back = touch.sample();
    expect(back.brake).toBeCloseTo(0.7);
    expect(back.moveForward).toBe(0);
  });

  it('steering is finer around the centre, full at full travel, and symmetric', () => {
    const touch = new TouchInput(() => 0);
    touch.setSpeed(20);
    const steer = (x: number): number => {
      touch.setStick(x, 0);
      return touch.sample().moveRight;
    };
    expect(steer(0)).toBe(0);
    expect(steer(1)).toBe(1);
    expect(steer(0.5)).toBeCloseTo(0.5 ** 1.5, 6);
    expect(steer(0.5)).toBeLessThan(0.5);
    expect(steer(-0.5)).toBeCloseTo(-steer(0.5), 6);
    for (let x = 0.1; x <= 1; x += 0.1) expect(steer(x)).toBeGreaterThan(steer(x - 0.1));
  });

  it('pushing forward on a slow board skates in short taps', () => {
    let now = 0;
    const touch = new TouchInput(() => now);
    const manager = new InputManager([touch]);
    touch.setSpeed(1);
    touch.setStick(0, -1);
    let pushes = 0;
    let longestHoldMs = 0;
    let holdMs = 0;
    for (now = 0; now < 3000; now += 1000 / 60) {
      const snap = manager.sample(1 / 60);
      if (snap.skatePressed) pushes++;
      holdMs = snap.skate ? holdMs + 1000 / 60 : 0;
      longestHoldMs = Math.max(longestHoldMs, holdMs);
    }
    expect(pushes).toBeGreaterThanOrEqual(4);
    expect(pushes).toBeLessThanOrEqual(6);
    // Never the 0.5 s hold that unstraps the board.
    expect(longestHoldMs).toBeLessThan(200);
  });

  it('does not skate at riding speed or with the stick at rest', () => {
    const touch = new TouchInput(() => 0);
    touch.setStick(0, -1);
    touch.setSpeed(12);
    expect(touch.sample().skate).toBe(false);
    touch.setSpeed(1);
    touch.setStick(0, -0.2);
    expect(touch.sample().skate).toBe(false);
  });

  it('a tap released before the next sample still produces one edge', () => {
    const touch = new TouchInput(() => 0);
    const manager = new InputManager([touch]);
    touch.press('jump');
    touch.release('jump');
    expect(manager.sample().jumpPressed).toBe(true);
    const next = manager.sample();
    expect(next.jump).toBe(false);
    expect(next.jumpPressed).toBe(false);
  });

  it('a held jump charges, then releases', () => {
    const touch = new TouchInput(() => 0);
    const manager = new InputManager([touch]);
    touch.press('jump');
    expect(manager.sample().jumpPressed).toBe(true);
    const held = manager.sample();
    expect(held.jump).toBe(true);
    expect(held.jumpPressed).toBe(false);
    touch.release('jump');
    expect(manager.sample().jump).toBe(false);
  });

  it('context taps reach the lift actions', () => {
    const touch = new TouchInput(() => 0);
    touch.press('interact');
    touch.release('interact');
    expect(touch.sample().interact).toBe(true);
    touch.press('liftSkip');
    touch.release('liftSkip');
    expect(touch.sample().liftSkipToTop).toBe(true);
  });

  it('reset clears stick, holds and latched taps', () => {
    const touch = new TouchInput(() => 0);
    touch.setStick(1, 1);
    touch.press('interact');
    touch.reset();
    expect(touch.sample()).toMatchObject({ moveRight: 0, brake: 0, interact: false });
  });
});
