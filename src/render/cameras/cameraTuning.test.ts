import { describe, expect, it } from 'vitest';
import {
  CAMERA_TUNING,
  fovCurveKmh,
  rollTargetDeg,
  speedLinesIntensity,
  springStep,
  windGain,
} from './cameraTuning';

describe('cameraTuning — curvas de percepção', () => {
  it('FOV bate exatamente nos keypoints do milestone', () => {
    expect(fovCurveKmh(0)).toBeCloseTo(65, 6);
    expect(fovCurveKmh(40)).toBeCloseTo(68, 6);
    expect(fovCurveKmh(80)).toBeCloseTo(74, 6);
    expect(fovCurveKmh(120)).toBeCloseTo(80, 6);
  });

  it('FOV é monotônica e clampada fora da tabela', () => {
    expect(fovCurveKmh(-10)).toBeCloseTo(65, 6);
    expect(fovCurveKmh(200)).toBeCloseTo(80, 6);
    let prev = fovCurveKmh(0);
    for (let kmh = 5; kmh <= 130; kmh += 5) {
      const v = fovCurveKmh(kmh);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it('30/60/90 km/h produzem FOVs claramente distintas (critério de captura)', () => {
    const fov30 = fovCurveKmh(30);
    const fov60 = fovCurveKmh(60);
    const fov90 = fovCurveKmh(90);
    expect(fov60 - fov30).toBeGreaterThanOrEqual(2);
    expect(fov90 - fov60).toBeGreaterThanOrEqual(2);
  });

  it('roll segue o edge e nunca compromete o horizonte', () => {
    expect(rollTargetDeg(0, true)).toBe(0);
    // Rotação plena (5°) em 60° de edge — mesma referência do banking do avatar.
    expect(rollTargetDeg(30, true)).toBeCloseTo(2.5, 6);
    expect(rollTargetDeg(60, true)).toBeCloseTo(5, 6);
    expect(rollTargetDeg(90, true)).toBe(5); // clamp
    expect(rollTargetDeg(-90, true)).toBe(-5);
    expect(Math.abs(rollTargetDeg(60, false))).toBeCloseTo(
      Math.abs(rollTargetDeg(60, true)) * 0.4,
      6,
    );
  });

  it('wind gain cresce quadrático e satura', () => {
    expect(windGain(0)).toBe(0);
    const g30 = windGain(30);
    const g60 = windGain(60);
    expect(g60 / g30).toBeGreaterThan(3.5); // quadrático abaixo da referência
    expect(g60 / g30).toBeLessThan(4.5);
    expect(windGain(500)).toBeCloseTo(0.5, 6); // cap
  });

  it('speed lines despertam na faixa de feedback (32-68 km/h, r41)', () => {
    expect(speedLinesIntensity(0)).toBe(0);
    expect(speedLinesIntensity(20)).toBe(0);
    expect(speedLinesIntensity(32)).toBeCloseTo(0, 6); // início da faixa
    expect(speedLinesIntensity(50)).toBeCloseTo(0.5, 6); // meio da faixa
    expect(speedLinesIntensity(68)).toBeCloseTo(1, 6); // saturação
    expect(speedLinesIntensity(200)).toBeCloseTo(1, 6);
  });

  it('springStep converge para o alvo (crítico)', () => {
    let v = 0;
    let vel = 0;
    for (let i = 0; i < 600; i++) {
      const r = springStep(v, vel, 10, CAMERA_TUNING.stiffnessH, 1, 1 / 60);
      v = r.value;
      vel = r.velocity;
    }
    expect(v).toBeCloseTo(10, 3);
    expect(Math.abs(vel)).toBeLessThan(0.01);
  });
});
