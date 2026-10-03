import { describe, expect, it } from 'vitest';
import { smoothstep01 } from '../math';
import {
  availableLateralGrip,
  classifyEdgeState,
  edgeGripFactor,
  pressureGripFactor,
  slipGripFactor,
  speedGripFactor,
  SURFACES,
  yawSpeedFactor,
  DEFAULT_TUNING,
} from './SnowboardTuning';

describe('SnowboardTuning — curvas', () => {
  it('smoothstep01 é monotônico e limitado', () => {
    expect(smoothstep01(-1, 0, 1)).toBe(0);
    expect(smoothstep01(2, 0, 1)).toBe(1);
    expect(smoothstep01(0.5, 0, 1)).toBeCloseTo(0.5, 6);
    for (let x = 0; x <= 10; x += 0.5) {
      const next = smoothstep01(x + 0.5, 0, 10);
      expect(next).toBeGreaterThanOrEqual(smoothstep01(x, 0, 10));
    }
  });

  it('edgeGripFactor: sem edge não há grip; mordida completa ~12°; excessive edge lava fora', () => {
    expect(edgeGripFactor(0)).toBeLessThan(0.05);
    expect(edgeGripFactor(DEFAULT_TUNING.edgeBiteFullDeg)).toBeCloseTo(1, 6);
    expect(edgeGripFactor(30)).toBeCloseTo(1, 6); // platô entre mordida e wash-out
    expect(edgeGripFactor(9)).toBeGreaterThan(edgeGripFactor(3));
    const excessive = edgeGripFactor(70);
    expect(excessive).toBeLessThan(1);
    expect(excessive).toBeGreaterThanOrEqual(DEFAULT_TUNING.excessiveEdgeRemainder - 0.01);
  });

  it('slipGripFactor: segura até o break e libera progressivamente', () => {
    expect(slipGripFactor(0)).toBeCloseTo(1, 6);
    expect(slipGripFactor(DEFAULT_TUNING.slipBreakDeg - 1)).toBeCloseTo(1, 6);
    expect(slipGripFactor(25)).toBeLessThan(1);
    expect(slipGripFactor(45)).toBeCloseTo(DEFAULT_TUNING.slipRemainder, 6);
    expect(slipGripFactor(-30)).toBe(slipGripFactor(30)); // simétrico
  });

  it('speedGripFactor: sem velocidade não morde; alto velocidade degrada pouco', () => {
    expect(speedGripFactor(0)).toBe(0);
    expect(speedGripFactor(10)).toBeCloseTo(1, 6);
    expect(speedGripFactor(40)).toBeLessThan(1);
    expect(speedGripFactor(40)).toBeGreaterThanOrEqual(DEFAULT_TUNING.gripHighSpeedFloor - 0.01);
  });

  it('pressureGripFactor e yawSpeedFactor são monotônicos/limitados', () => {
    expect(pressureGripFactor(0)).toBeCloseTo(DEFAULT_TUNING.pressureMin, 6);
    expect(pressureGripFactor(1)).toBeCloseTo(1, 6);
    expect(yawSpeedFactor(0)).toBeCloseTo(DEFAULT_TUNING.yawSpeedRampMin, 6);
    expect(yawSpeedFactor(20)).toBeCloseTo(1, 6);
    expect(yawSpeedFactor(50)).toBeGreaterThanOrEqual(
      DEFAULT_TUNING.yawHighSpeedFloor * 0.99 - 0.01,
    );
  });

  it('availableLateralGrip compõe os fatores e distingue superfícies', () => {
    const inputs = { edgeAngleDeg: 42, slipAngleDeg: 0, speed: 10, pressure01: 1 };
    const packed = availableLateralGrip(inputs);
    expect(packed).toBeCloseTo(DEFAULT_TUNING.baseLateralGrip, 3);

    const ice = availableLateralGrip(inputs, {
      ...DEFAULT_TUNING,
      surface: SURFACES.ice,
    });
    expect(ice / packed).toBeCloseTo(SURFACES.ice.gripMultiplier, 6);

    // Edge excessiva gripa menos que a ótima; slip alto solta o edge.
    expect(availableLateralGrip({ ...inputs, edgeAngleDeg: 70 })).toBeLessThan(packed);
    expect(availableLateralGrip({ ...inputs, slipAngleDeg: 40 })).toBeLessThan(packed / 2);
  });

  it('classifyEdgeState rotula os regimes do critério de aceitação', () => {
    expect(classifyEdgeState(false, 10, 30, 0, 0).label).toBe('AIRBORNE');
    expect(classifyEdgeState(true, 0.5, 30, 0, 0).label).toBe('GLIDE');
    expect(classifyEdgeState(true, 10, 40, 2, 0.05).label).toBe('CLEAN CARVE');
    expect(classifyEdgeState(true, 10, 40, 15, 0.4).label).toBe('PARTIAL SKID');
    expect(classifyEdgeState(true, 10, 40, 35, 0.9).label).toBe('FULL SKID');
    expect(classifyEdgeState(true, 10, 40, 2, 0.1).tone).toBe('good');
    expect(classifyEdgeState(true, 10, 40, 35, 0.9).tone).toBe('bad');
  });
});

describe('SnowboardTuning — invariantes', () => {
  it('autoridade de yaw: base plana + alcance da edge = autoridade cheia', () => {
    // A física compõe a autoridade como flatBase + range × mordida: com a
    // mordida completa as duas parcelas têm de somar exatamente 1 — nada
    // retido — e a mordida completa é realmente cheia.
    expect(DEFAULT_TUNING.flatBaseYawAuthority + DEFAULT_TUNING.edgeAuthorityRange).toBeCloseTo(
      1,
      6,
    );
    expect(edgeGripFactor(DEFAULT_TUNING.edgeBiteFullDeg)).toBeCloseTo(1, 6);
  });

  it('edge liberada segura no mínimo o que a neve escorregada dá (μ·g)', () => {
    expect(DEFAULT_TUNING.slipRemainder * DEFAULT_TUNING.baseLateralGrip).toBeGreaterThanOrEqual(
      DEFAULT_TUNING.surface.kineticFriction * 9.81,
    );
  });

  it('monotonia: slip só solta grip; edge morde até o wash-out; yaw só relaxa em alta velocidade', () => {
    for (let slip = 0; slip <= 90; slip += 3) {
      expect(slipGripFactor(slip + 3)).toBeLessThanOrEqual(slipGripFactor(slip));
    }
    for (let deg = 0; deg + 3 <= DEFAULT_TUNING.excessiveEdgeStartDeg; deg += 3) {
      expect(edgeGripFactor(deg + 3)).toBeGreaterThanOrEqual(edgeGripFactor(deg));
    }
    for (let speed = DEFAULT_TUNING.yawHighSpeedDropStart; speed <= 100; speed += 5) {
      expect(yawSpeedFactor(speed + 5)).toBeLessThanOrEqual(yawSpeedFactor(speed));
    }
  });
});
