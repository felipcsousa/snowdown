import { expect, it } from 'vitest';
import { cappedSize, TEXTURE_BUDGET } from './textureBudget';

it('fits the longer side to the budget and never enlarges', () => {
  expect(cappedSize(4096, 4096, 1024)).toEqual({ width: 1024, height: 1024 });
  expect(cappedSize(2048, 1024, 1024)).toEqual({ width: 1024, height: 512 });
  expect(cappedSize(512, 512, 1024)).toEqual({ width: 512, height: 512 });
});

it('keeps the hero at or under the crowd budget, values pinned', () => {
  // The fallback player body is the crowd template and keeps the higher
  // cap; if the hero reads soft on phones, the knob is `hero` — not `crowd`.
  expect(TEXTURE_BUDGET.hero).toBeLessThanOrEqual(TEXTURE_BUDGET.crowd);
  expect(TEXTURE_BUDGET).toEqual({
    hero: 1024,
    staff: 1024,
    prop: 1024,
    crowd: 2048,
    villageAtlas: 2048,
  });
});
