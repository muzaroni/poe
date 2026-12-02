import iconData from './icon-data.json';
import { compatibleSupports, readWarrant, screenshotSkillName } from './warrant';
import { iconScore, resolveSupportRow, supportCells, supportTier, type Cell } from './support-vision';

type Box = { x0: number; y0: number; x1: number; y1: number };
export type OcrRow = { text: string; bbox: Box };
const iconPaths: Record<string, string> = iconData.icons;
const shifts = [-2, -1, 0, 1, 2];

export function joinWrappedSkillRows(lines: OcrRow[]) {
  const sorted = lines.filter(({ bbox }) => bbox.y1 - bbox.y0 >= 6)
    .sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
  const joined: OcrRow[] = [];
  for (let index = 0; index < sorted.length; index++) {
    const line = sorted[index];
    const next = sorted[index + 1];
    if (next && Math.abs(next.bbox.x0 - line.bbox.x0) <= 12 &&
      next.bbox.y0 >= line.bbox.y1 - 4 && next.bbox.y0 <= line.bbox.y1 + 12) {
      const name = screenshotSkillName(`${line.text.trim()} ${next.text.trim()}`, true);
      if (name) {
        joined.push({ text: name, bbox: { ...line.bbox, x1: Math.max(line.bbox.x1, next.bbox.x1), y1: next.bbox.y1 } });
        index++;
        continue;
      }
    }
    joined.push(line);
  }
  return joined;
}

function sampler() {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  return (image: CanvasImageSource, x: number, y: number, width: number, height: number, size: number) => {
    canvas.width = canvas.height = size;
    context.drawImage(image, x, y, width, height, 0, 0, size, size);
    return context.getImageData(0, 0, size, size);
  };
}

async function loadTemplate(path: string, sample: ReturnType<typeof sampler>) {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = iconData.base + path;
  await image.decode();
  return {
    coarse: sample(image, 0, 0, image.width, image.height, 16),
    fine: sample(image, 0, 0, image.width, image.height, 32),
  };
}

function matchTemplate(canvas: HTMLCanvasElement, cell: Cell, templates: Awaited<ReturnType<typeof loadTemplate>>[], sample: ReturnType<typeof sampler>) {
  const variants = [.85, 1, 1.15].map(scale => {
    const inset = cell.side * (1 - scale) / 2;
    const rect = [canvas, cell.x + inset, cell.y + inset, cell.side * scale, cell.side * scale] as const;
    return { coarse: sample(...rect, 16), fine: sample(...rect, 32) };
  });
  const shortlist = templates.map((template, index) => ({
    index,
    score: Math.max(...variants.map(variant => iconScore(variant.coarse, template.coarse, 0, 0, true))),
  })).sort((a, b) => b.score - a.score).slice(0, 8);
  const refine = (crops: typeof variants) => shortlist.map(({ index }) => ({
    index,
    score: Math.max(...crops.flatMap(variant => shifts.flatMap(dy =>
      shifts.map(dx => iconScore(variant.fine, templates[index].fine, dx, dy)),
    ))),
  })).sort((a, b) => b.score - a.score);
  const ranked = refine([variants[1]]);
  if (ranked[0] && (ranked[0].score < .60 || ranked[0].score - (ranked[1]?.score ?? 0) < .01)) return refine(variants);
  return ranked;
}

export async function recognizeSupports(canvas: HTMLCanvasElement, text: string, lines: OcrRow[]) {
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const sample = sampler();
  const templates = new Map<string, ReturnType<typeof loadTemplate>>();
  const rows = readWarrant(text).groups.flatMap(skill => {
    const line = lines.find(candidate => screenshotSkillName(candidate.text) === skill.text);
    return line ? [{ skill, bbox: line.bbox }] : [];
  }).sort((a, b) => a.bbox.y0 - b.bbox.y0);
  const supports = new Map<string, string[]>();
  const unresolvedBySkill: Record<string, number> = {};
  const inferredBySkill: Record<string, string[]> = {};
  const centers = rows.map(({ bbox }) => (bbox.y0 + bbox.y1) / 2);
  const pitch = (centers.at(-1)! - centers[0]) / (centers.length - 1);
  const regular = centers.length >= 4 && pitch >= 28 && pitch <= 150 &&
    centers.every((center, index) => Math.abs(center - (centers[0] + pitch * index)) < pitch * .32);
  for (const [index, { skill, bbox }] of rows.entries()) {
    const pool = compatibleSupports(skill.text);
    if (!pool.length) continue;
    const boxHeight = bbox.y1 - bbox.y0;
    const useGrid = regular && boxHeight > pitch * .48;
    const rowHeight = useGrid ? Math.round(pitch) : Math.min(150, Math.max(28, boxHeight) * 2);
    const center = useGrid ? centers[0] + pitch * index : centers[index];
    const cells = supportCells(pixels, center, rowHeight,
      Math.floor(canvas.width * .49), Math.floor(canvas.width * .88));
    const slots: string[][] = [];
    for (const cell of cells) {
      const tier = supportTier(pixels, cell);
      if (!tier) { slots.push([]); continue; }
      const art = new Map<string, { path: string; labels: string[] }>();
      for (const support of pool.filter(candidate => candidate.text.endsWith(`(Tier ${tier})`))) {
        const path = iconPaths[support.id];
        if (!path) continue;
        const key = path.split('__').at(-1)!;
        const same = art.get(key);
        if (same) same.labels.push(support.text);
        else art.set(key, { path, labels: [support.text] });
      }
      const entries = [...art.entries()];
      const loaded = await Promise.allSettled(entries.map(([, entry]) => {
        if (!templates.has(entry.path)) templates.set(entry.path, loadTemplate(entry.path, sample));
        return templates.get(entry.path)!;
      }));
      const available = loaded.flatMap((result, index) =>
        result.status === 'fulfilled' ? [{ key: entries[index][0], ...entries[index][1], template: result.value }] : []);
      const [best, runner] = matchTemplate(canvas, cell, available.map(entry => entry.template), sample);
      const candidate = best && available[best.index];
      const floor = candidate && candidate.key.startsWith('merc') ? .70 : .54;
      slots.push(candidate && best.score >= floor && (!runner || best.score - runner.score >= .01)
        ? [...new Set(candidate.labels)] : []);
    }
    const { labels, unresolved, inferred } = resolveSupportRow(slots);
    supports.set(skill.text, labels);
    if (unresolved) unresolvedBySkill[skill.text] = unresolved;
    if (inferred.length) inferredBySkill[skill.text] = inferred;
  }
  return {
    text: text.split('\n').flatMap(line => [line, ...(supports.get(line) ?? [])]).join('\n'),
    unresolvedBySkill,
    inferredBySkill,
  };
}
