import { describe, expect, it } from 'vitest';
import { createInputSnapshot, desiredDirection } from './InputSnapshot';

describe('desiredDirection', () => {
  it('retorna null sem intenção direcional', () => {
    expect(desiredDirection(createInputSnapshot())).toBeNull();
  });

  it('normaliza a intenção para um vetor unitário no plano XZ', () => {
    const input = createInputSnapshot();
    input.moveForward = 1;
    expect(desiredDirection(input)).toEqual({ x: 0, y: 0, z: -1 });

    input.moveForward = 0;
    input.moveRight = 1;
    expect(desiredDirection(input)).toEqual({ x: 1, y: 0, z: 0 });

    input.moveForward = 1;
    input.moveRight = 1;
    const dir = desiredDirection(input)!;
    expect(Math.hypot(dir.x, dir.y, dir.z)).toBeCloseTo(1, 6);
    expect(dir.z).toBeCloseTo(-1 / Math.SQRT2, 6);
  });

  it('valores analógicos produzem a mesma direção', () => {
    const input = createInputSnapshot();
    input.moveForward = 0.5;
    input.moveRight = 0.5;
    expect(desiredDirection(input)).toEqual(
      desiredDirection({ ...input, moveForward: 1, moveRight: 1 }),
    );
  });
});
