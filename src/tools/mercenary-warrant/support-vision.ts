// Browser adaptation of PoEMercPricer src/vision.rs. See public/licenses/PoEMercPricer-LICENSE.txt.
export type Cell = { x: number; y: number; side: number };

export function resolveSupportRow(slots: string[][]) {
  const family = (label: string) => label.replace(/^(?:Greater|Lesser) /, '').replace(/ \(Tier [123]\)$/, '')
    .replace(/^Increased Area of Effect$/, 'Area of Effect');
  const remaining = slots.map(candidates => [...candidates].sort((a, b) => family(a).localeCompare(family(b))));
  const inferred = new Set<string>();
  while (true) {
    const used = new Set(remaining.filter(slot => slot.length === 1).map(slot => family(slot[0])));
    let changed = false;
    for (let index = 0; index < remaining.length; index++) {
      const slot = remaining[index];
      if (slot.length <= 1) continue;
      remaining[index] = slot.filter(label => !used.has(family(label)));
      if (remaining[index].length !== slot.length) changed = true;
    }
    if (changed) continue;

    // Like PoEMercPricer, consume a shared candidate set when exactly enough
    // slots remain to contain each family once. The order is inferred.
    const buckets = new Map<string, number[]>();
    remaining.forEach((slot, index) => {
      if (slot.length <= 1) return;
      const key = JSON.stringify(slot.map(family));
      buckets.set(key, [...(buckets.get(key) ?? []), index]);
    });
    for (const members of buckets.values()) {
      if (members.length !== remaining[members[0]].length) continue;
      members.forEach((index, position) => {
        const label = remaining[index][position];
        remaining[index] = [label];
        inferred.add(label);
      });
      changed = true;
      break;
    }
    if (!changed) break;
  }
  const matches = remaining.flatMap(slot => slot.length === 1 ? slot : []);
  const unique = matches.filter(label => matches.filter(other => family(other) === family(label)).length === 1);
  return { labels: unique, unresolved: slots.length - unique.length, inferred: unique.filter(label => inferred.has(label)) };
}

export function supportCells(image: ImageData, centerY: number, rowHeight: number, left: number, right: number): Cell[] {
  const side = Math.round(rowHeight * 6 / 7);
  const y = Math.max(0, Math.round(centerY - rowHeight / 2));
  const width = right - left;
  const height = Math.min(image.height - y, rowHeight);
  if (width <= 0 || height <= 0 || side < 16) return [];
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    const offset = ((y + Math.floor(i / width)) * image.width + left + i % width) * 4;
    const [r, g, b] = image.data.subarray(offset, offset + 3);
    const range = r - Math.min(g, b);
    if (r >= 72 && r >= g && range >= .18 * r && g - b >= .3 * range && g - b <= .967 * range) mask[i] = 1;
  }
  const pieces: { left: number; right: number; area: number }[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const stack = [i];
    mask[i] = 0;
    let lo = width, hi = 0, top = height, bottom = 0, area = 0;
    while (stack.length) {
      const at = stack.pop()!;
      const x = at % width, row = Math.floor(at / width);
      lo = Math.min(lo, x); hi = Math.max(hi, x);
      top = Math.min(top, row); bottom = Math.max(bottom, row);
      area++;
      for (const next of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) {
        if (mask[next]) {
          mask[next] = 0;
          stack.push(next);
        }
      }
    }
    if (area >= 8 && bottom - top >= 3 && bottom - top < side * 1.5 && hi - lo < side * 1.5) {
      pieces.push({ left: lo + left, right: hi + left, area });
    }
  }
  const clusters: typeof pieces = [];
  for (const piece of pieces.sort((a, b) => a.left - b.left)) {
    const last = clusters.at(-1);
    if (last && piece.left <= last.right + Math.max(3, side / 6)) {
      last.right = Math.max(last.right, piece.right);
      last.area += piece.area;
    } else clusters.push(piece);
  }
  const shaped = clusters.filter(cluster => {
    const span = cluster.right - cluster.left + 1;
    return cluster.area >= side / 2 && span >= side / 3 && span <= side * 1.5;
  });
  const center = (cluster: typeof pieces[number]) => (cluster.left + cluster.right) / 2;
  const anchors = shaped.filter(cluster => cluster.area >= side * 2);
  if (!anchors.length) return [];
  const pitches = anchors.slice(1).map((cluster, i) => center(cluster) - center(anchors[i]))
    .filter(pitch => pitch >= side / 2 && pitch <= side * 2).sort((a, b) => a - b);
  const pitch = pitches[Math.floor(pitches.length / 2)] ?? side * 1.2;
  const cellSide = Math.round(Math.min(side, Math.max(side * .75, pitch * 5 / 6)));
  const origin = center(anchors[0]);
  return shaped.filter(cluster => {
    const position = (center(cluster) - origin) / pitch;
    return Math.abs(position - Math.round(position)) <= 1 / 3;
  }).map(cluster => ({
    x: Math.max(0, Math.min(image.width - cellSide, Math.round(center(cluster) - cellSide / 2))),
    y: Math.max(0, Math.min(image.height - cellSide, Math.round(centerY - cellSide / 2))),
    side: cellSide,
  }));
}

export function supportTier(image: ImageData, cell: Cell) {
  const { x, y, side } = cell;
  const top = y + Math.floor(side * 13 / 24);
  const bottom = y + Math.floor(side * 15 / 16);
  let strokes = 0;
  let strokeStart = -1;
  let strokeEnd = -1;
  const countStroke = () => {
    if (strokeStart >= 0 && strokeEnd - strokeStart + 1 <= Math.max(3, Math.floor(side / 8))) strokes++;
  };
  for (let col = x + Math.floor(side * .48); col < x + Math.floor(side * 11 / 12); col++) {
    let run = 0;
    let stroke = 0;
    for (let row = top; row < bottom; row++) {
      const i = (row * image.width + col) * 4;
      const [r, g, b] = image.data.subarray(i, i + 3);
      run = r >= 105 && g >= 65 && r >= 1.4 * b && g >= 1.1 * b ? run + 1 : 0;
      // Numerals reach the badge baseline. Gold in the upper artwork can
      // otherwise add a false third stroke to a tier-II gem.
      if (row >= y + Math.floor(side * .80)) stroke = Math.max(stroke, run);
    }
    const on = stroke >= Math.max(3, Math.floor((bottom - top) * .4));
    if (!on) continue;
    // A thin numeral stroke can have a one-pixel gap after scaling.
    if (strokeStart < 0 || col - strokeEnd > 2) {
      countStroke();
      strokeStart = col;
    }
    strokeEnd = col;
  }
  countStroke();
  return Math.min(3, strokes);
}

export function iconScore(a: ImageData, b: ImageData, dx: number, dy: number, coarse = false) {
  const size = b.width;
  const sums = new Float64Array(15);
  let count = 0, error = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const ax = x + dx, ay = y + dy;
    if (ax < 0 || ay < 0 || ax >= size || ay >= size ||
        (ax >= Math.floor(size * .4) && ay >= Math.floor(size * .55))) continue;
    const j = (y * size + x) * 4, i = (ay * size + ax) * 4;
    if (b.data[j + 3] < 24 || Math.max(b.data[j], b.data[j + 1], b.data[j + 2]) < 10) continue;
    count++;
    for (let channel = 0; channel < 3; channel++) {
      const p = a.data[i + channel], q = b.data[j + channel], c = channel * 5;
      sums[c] += p; sums[c + 1] += q;
      sums[c + 2] += p * p; sums[c + 3] += q * q; sums[c + 4] += p * q;
      error += Math.abs(p - q);
    }
  }
  if (count < 32) return 0;
  let correlation = 0, varianceA = 0, varianceB = 0;
  for (let c = 0; c < sums.length; c += 5) {
    correlation += sums[c + 4] - sums[c] * sums[c + 1] / count;
    varianceA += sums[c + 2] - sums[c] ** 2 / count;
    varianceB += sums[c + 3] - sums[c + 1] ** 2 / count;
  }
  const denominator = Math.sqrt(varianceA * varianceB);
  const ncc = denominator > .001 ? correlation / denominator : 0;
  return coarse ? ncc : .65 * ncc + .35 * (1 - error / (count * 3 * 255));
}
