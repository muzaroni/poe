import { expect, it } from 'vitest';
import { savedArea } from './game-capture';

it('reuses the panel crop only at the original capture dimensions', () => {
  const area = { x: .25, y: .05, width: .5, height: .9 };
  const crop = { area, width: 1920, height: 1080 };
  expect(savedArea(crop, { width: 1920, height: 1080 })).toEqual(area);
  expect(savedArea(crop, { width: 2560, height: 1440 })).toBeUndefined();
  expect(savedArea(crop, { width: 1920, height: 1200 })).toBeUndefined();
  expect(savedArea(undefined, { width: 1920, height: 1080 })).toBeUndefined();
});
