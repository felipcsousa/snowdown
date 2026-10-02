import { expect, it } from 'vitest';
import { cappedSize } from './textureBudget';

it('fits the longer side to the budget and never enlarges', () => {
  expect(cappedSize(4096, 4096, 1024)).toEqual({ width: 1024, height: 1024 });
  expect(cappedSize(2048, 1024, 1024)).toEqual({ width: 1024, height: 512 });
  expect(cappedSize(512, 512, 1024)).toEqual({ width: 512, height: 512 });
});
