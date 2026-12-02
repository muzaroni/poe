import { readFile } from 'node:fs/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { scoreWarrant } from './score';

afterEach(() => vi.unstubAllGlobals());

it('scores two warrant rolls with the packaged PoEMercPricer WebAssembly engine', async () => {
  const bytes = await readFile(new URL('./scorer/warrant_scorer.wasm', import.meta.url));
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(bytes))));

  const base = {
    build: 'Flaming Charlatan',
    level: 83,
    skills: [
      { name: 'Wave of Conviction of Trarthus', supports: [] },
      { name: 'Holy Mortar', supports: [{ name: 'Added Fire', tier: 2 }] },
    ],
  };
  const skipped = await scoreWarrant(base);
  expect(skipped).toMatchObject({ score: 17, band: 'skip' });

  const linked = await scoreWarrant({
    ...base,
    skills: [
      { name: 'Wave of Conviction of Trarthus', supports: [{ name: 'Added Fire', tier: 2 }] },
      { name: 'Meteor', supports: [] },
    ],
  });
  expect(linked.score).toBeCloseTo(36.6);
  expect(linked.breakdown).toContainEqual(expect.objectContaining({
    label: 'Added Fire on Wave of Conviction',
    points: expect.closeTo(13.6),
  }));

  const frosthand = { ...base, build: 'Frosthand', skills: [
    { name: 'Ice Nova', supports: ['Ailment Effect', 'Elemental Focus', 'Cold Penetration', 'Added Cold', 'Faster Casting']
      .map(name => ({ name, tier: 2 })) },
  ] };
  expect(await scoreWarrant(frosthand)).toMatchObject({ score: 62, estimate: true });
  expect(await scoreWarrant({ ...frosthand, build: 'Unknown' })).toMatchObject({ band: 'unsupported' });
});
