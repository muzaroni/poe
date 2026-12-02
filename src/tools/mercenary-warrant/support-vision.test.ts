import { expect, it } from 'vitest';
import { resolveSupportRow, supportTier } from './support-vision';

it('counts tier strokes reaching the badge baseline and ignores taller artwork above it', () => {
  const side = 48;
  const data = new Uint8ClampedArray(side * side * 4);
  const paint = (x: number, top: number, bottom: number) => {
    for (let row = top; row <= bottom; row++) {
      data.set([180, 140, 70, 255], (row * side + x) * 4);
    }
  };
  paint(21, 26, 35);
  paint(29, 30, 40);
  paint(31, 30, 40);
  paint(35, 30, 40);
  const pixels = { width: side, height: side, data } as ImageData;
  const cell = { x: 0, y: 0, side };
  expect(supportTier(pixels, cell)).toBe(2);
  paint(24, 30, 40);
  expect(supportTier(pixels, cell)).toBe(3);
});

it('uses both shared-art families when two slots consume the same pair', () => {
  const result = resolveSupportRow([
    ['Multiple Totems (Tier 3)'],
    ['Physical as Extra (Tier 2)', 'Ironwood (Tier 2)'],
    ['Greater Physical as Extra (Tier 3)', 'Greater Ironwood (Tier 3)'],
  ]);
  expect(result.labels).toEqual(['Multiple Totems (Tier 3)', 'Ironwood (Tier 2)', 'Greater Physical as Extra (Tier 3)']);
  expect(result.inferred).toEqual(result.labels.slice(1));
  expect(result.unresolved).toBe(0);
  expect(resolveSupportRow([['Ironwood (Tier 2)', 'Physical as Extra (Tier 2)']]).unresolved).toBe(1);
});
