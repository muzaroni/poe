import { selectable, type Edge, type Tree } from './data';
import { connected, emptyPlan } from './planning';

function sampleEdge({ a, b, arc }: Edge, fraction: number) {
  if (!arc) return { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction };
  const start = Math.atan2(a.y - arc.y, a.x - arc.x);
  const end = Math.atan2(b.y - arc.y, b.x - arc.x);
  const angle = start + Math.atan2(Math.sin(end - start), Math.cos(end - start)) * fraction;
  const radius = Math.hypot(a.x - arc.x, a.y - arc.y);
  return { x: arc.x + radius * Math.cos(angle), y: arc.y + radius * Math.sin(angle) };
}

export function matchAtlasScreenshot(tree: Tree, { data, width, height }: ImageData) {
  const blue = new Float32Array(width * height);
  for (let pixel = 0; pixel < blue.length; pixel++) {
    const index = pixel * 4;
    const red = data[index];
    blue[pixel] = Math.max(0, Math.min(1, (data[index + 2] - red - 19) / 38, (red - 38) / 70));
  }

  const { left, right, top, bottom } = tree.bounds;
  const center = { x: (left + right) / 2, y: (top + bottom) / 2 };
  const edges = tree.edges.filter(edge => !edge.gateway).map(edge => ({
    edge,
    length: Math.hypot(edge.b.x - edge.a.x, edge.b.y - edge.a.y),
    points: Array.from({ length: 7 }, (_, i) => {
      const point = sampleEdge(edge, 0.32 + i * 0.06);
      return { x: point.x - center.x, y: point.y - center.y };
    }),
  }));

  function sample(x: number, y: number) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= width - 1 || iy >= height - 1) return 0;
    const index = iy * width + ix;
    const dx = x - ix;
    const dy = y - iy;
    return (blue[index] * (1 - dx) + blue[index + 1] * dx) * (1 - dy)
      + (blue[index + width] * (1 - dx) + blue[index + width + 1] * dx) * dy;
  }

  const maxScale = Math.min(width / (right - left), height / (bottom - top));
  const landmarks = edges.filter(item => item.length * maxScale > 16);
  let best = { score: 0, x: width / 2, y: height / 2, scale: maxScale };
  function search(x: number, y: number, scale: number, spread: number, fine = false) {
    let score = 0;
    for (const { points } of fine ? edges : landmarks) {
      let sum = 0;
      const step = fine ? 1 : 3;
      for (let i = 0; i < points.length; i += step) {
        const point = points[i];
        const px = x + point.x * scale;
        const py = y + point.y * scale;
        sum += spread ? Math.max(sample(px, py), sample(px - spread, py), sample(px + spread, py),
          sample(px, py - spread), sample(px, py + spread)) : sample(px, py);
      }
      score += (sum / (fine ? points.length : 3)) ** 2;
    }
    if (score > best.score) best = { score, x, y, scale };
  }

  for (let ratio = 0.55; ratio <= 1.09; ratio += 0.025) {
    for (let x = 0.38; x <= 0.62; x += 0.009) {
      for (let y = 0.38; y <= 0.64; y += 0.009) search(width * x, height * y, maxScale * ratio, 2);
    }
  }

  const rough = best;
  best = { ...rough, score: 0 };
  for (let ds = -6; ds <= 6; ds++) {
    for (let dx = -6; dx <= 6; dx++) {
      for (let dy = -6; dy <= 6; dy++) search(rough.x + dx, rough.y + dy, rough.scale + maxScale * ds * 0.003, 0);
    }
  }

  if (best.score < 2) throw new Error('Could not align the allocated paths. Use a centered screenshot of the full Atlas with visible allocations, and check the selected tree version.');

  const aligned = best;
  best = { ...aligned, score: 0 };
  for (let ds = -4; ds <= 4; ds++) {
    for (let dx = -4; dx <= 4; dx++) {
      for (let dy = -4; dy <= 4; dy++) search(aligned.x + dx * 0.25, aligned.y + dy * 0.25, aligned.scale + maxScale * ds * 0.0008, 0, true);
    }
  }

  const strong = new Set<number>();
  const possible = new Set<number>();
  for (const { edge, points } of edges) {
    const score = points.reduce((sum, point) => sum + sample(best.x + point.x * best.scale, best.y + point.y * best.scale), 0) / points.length;
    if (score < 0.22) continue;
    for (const node of [edge.a, edge.b]) {
      if (!selectable(tree, node.id)) continue;
      possible.add(node.id);
      if (score >= 0.32) strong.add(node.id);
    }
  }

  const allocated = connected(tree, strong);
  if (!allocated.size) throw new Error('Could not find a connected allocation from the Atlas starting point. Check that the center of the tree is visible.');
  return {
    plan: { ...emptyPlan(tree.budget), allocated },
    uncertain: [...possible].filter(id => !allocated.has(id)),
  };
}

export async function readAtlasScreenshot(file: File, tree: Tree) {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('Could not read this image. Choose a PNG, JPEG, or WebP screenshot.');
  });
  try {
    const scale = Math.min(1, 1200 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image processing is unavailable in this browser.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return matchAtlasScreenshot(tree, context.getImageData(0, 0, canvas.width, canvas.height));
  } finally {
    image.close();
  }
}
