import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';

const { positionals: [version, checkout], values: { ref } } = parseArgs({ allowPositionals: true, options: { ref: { type: 'string' } } });
if (!/^\d+\.\d+\.\d+[a-z]?$/.test(version ?? '')) {
  throw new Error('Usage: node scripts/refresh-atlas.mjs <version> [official export checkout] [--ref <git ref>]');
}

// Snapshot a versioned Grinding Gear Games export, following Path of Pathing's
// fetchGithubTrees.py. Use the same official sprite coordinates and files.
const source = `https://raw.githubusercontent.com/grindinggear/atlastree-export/${ref ?? version}/`;
async function asset(file) {
  if (checkout) return readFile(join(checkout, file));
  const response = await fetch(new URL(file, source), { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

const variants = [
  ['league', 'league.json'],
  ['standard', 'data.json'],
];
const zoom = '0.5';
const folder = new URL(`../public/data/atlas/${version}/`, import.meta.url);
const trees = await Promise.all(variants.map(async ([key, file]) => {
  const tree = JSON.parse(await asset(file));
  const sprites = Object.fromEntries(Object.entries(tree.sprites)
    .filter(([family]) => !['background', 'line'].includes(family))
    .map(([family, levels]) => {
      const sprite = levels[family === 'masteryOverlay' ? '1' : zoom];
      if (!sprite) throw new Error(`Missing ${family} sprites in ${file}`);
      return [family, { ...sprite, filename: basename(new URL(sprite.filename).pathname) }];
    }));
  return [key, { ...tree, sprites, imageZoomLevels: undefined }];
}));
const images = new Set(trees.flatMap(([, tree]) => Object.values(tree.sprites).map(sprite => sprite.filename)));
const files = await Promise.all([...images].map(async file => [file, await asset(`assets/${file}`)]));
await mkdir(folder, { recursive: true });
await Promise.all(files.map(([file, bytes]) => writeFile(new URL(file, folder), bytes)));
for (const [key, tree] of trees) {
  await writeFile(new URL(`${key}.json`, folder), JSON.stringify(tree));
  console.log(`${version} ${key}: ${Object.keys(tree.nodes).length - 1} positioned entries`);
}
