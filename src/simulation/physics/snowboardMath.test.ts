import { describe, expect, it } from 'vitest';
import {
  decomposeVelocity,
  forwardOnSurface,
  lateralFromForwardNormal,
  normalizeVec,
  projectOnPlane,
  rateBlend,
  vecLength,
  yawToForward,
} from './snowboardMath';

const UP = { x: 0, y: 1, z: 0 };

describe('snowboardMath', () => {
  it('projectOnPlane remove a componente normal', () => {
    const v = { x: 3, y: -4, z: 0 };
    const tangent = projectOnPlane(v, UP);
    expect(tangent).toEqual({ x: 3, y: 0, z: 0 });
  });

  it('yawToForward: yaw 0 = −Z, yaw +90° = +X (direita)', () => {
    expect(yawToForward(0)).toEqual({ x: 0, y: 0, z: -1 });
    const f = yawToForward(Math.PI / 2);
    expect(f.x).toBeCloseTo(1, 9);
    expect(f.z).toBeCloseTo(0, 9);
  });

  it('forwardOnSurface projeta o forward no plano inclinado', () => {
    const slopeNormal = normalizeVec({ x: 0, y: 0.9659, z: 0.2588 }); // 15° downhill +Z
    const f = forwardOnSurface(0, slopeNormal);
    expect(vecLength(f)).toBeCloseTo(1, 9);
    expect(f.z).toBeLessThan(0); // continua apontando −Z
    // ortogonal à normal
    expect(f.x * slopeNormal.x + f.y * slopeNormal.y + f.z * slopeNormal.z).toBeCloseTo(0, 9);
  });

  it('lateralFromForwardNormal: right = +X olhando para −Z em plano plano', () => {
    const right = lateralFromForwardNormal({ x: 0, y: 0, z: -1 }, UP);
    expect(right).toEqual({ x: 1, y: 0, z: 0 });
  });

  it('decomposeVelocity separa normal/longitudinal/lateral', () => {
    // descendo encosta 15° em direção +Z... aqui: plano plano, movimento diagonal
    const forward = { x: 0, y: 0, z: -1 };
    const lateral = { x: 1, y: 0, z: 0 };
    const v = { x: 2, y: -1, z: -3 };
    const d = decomposeVelocity(v, UP, forward, lateral);

    expect(d.normalSpeed).toBe(-1);
    expect(d.normalV).toEqual({ x: 0, y: -1, z: 0 });
    expect(d.tangent).toEqual({ x: 2, y: 0, z: -3 });
    expect(d.longSpeed).toBe(3); // v·forward = -(-3) → 3
    expect(d.latSpeed).toBe(2);
    expect(d.longitudinal).toEqual({ x: 0, y: 0, z: -3 });
    expect(d.lateral).toEqual({ x: 2, y: 0, z: 0 });
  });

  it('decomposeVelocity em encosta decompõe nos eixos da superfície', () => {
    const normal = normalizeVec({ x: 0, y: 0.9659, z: 0.2588 });
    const forward = forwardOnSurface(0, normal); // −Z projetado
    const lateral = lateralFromForwardNormal(forward, normal);
    const v = { x: 0, y: -5, z: 0 }; // caindo reto
    const d = decomposeVelocity(v, normal, forward, lateral);

    // componente tangencial aponta para +Z (morro abaixo)
    expect(d.tangent.z).toBeGreaterThan(0);
    expect(d.latSpeed).toBeCloseTo(0, 6); // sem componente lateral
    // recombinação reconstrói v
    const rebuilt = {
      x: d.normalV.x + d.longitudinal.x + d.lateral.x,
      y: d.normalV.y + d.longitudinal.y + d.lateral.y,
      z: d.normalV.z + d.longitudinal.z + d.lateral.z,
    };
    expect(rebuilt.x).toBeCloseTo(v.x, 9);
    expect(rebuilt.y).toBeCloseTo(v.y, 9);
    expect(rebuilt.z).toBeCloseTo(v.z, 9);
  });

  it('rateBlend limita em [0, 1]', () => {
    expect(rateBlend(10, 1 / 60)).toBeCloseTo(10 / 60, 9);
    expect(rateBlend(1000, 1)).toBe(1);
    expect(rateBlend(-1, 0.5)).toBe(0);
  });
});
