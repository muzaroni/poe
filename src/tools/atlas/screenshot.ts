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

  const spreadBlue = blue.map((value, index) => {
    const x = index % width;
    return Math.max(value, x >= 2 ? blue[index - 2] : 0, x + 2 < width ? blue[index + 2] : 0,
      blue[index - 2 * width] ?? 0, blue[index + 2 * width] ?? 0);
  });

  const fitScale = Math.min(width / (right - left), height / (bottom - top));
  const landmarks = edges.filter(item => item.length * fitScale > 16);
  let best = { score: 0, x: width / 2, y: height / 2, scale: fitScale };
  function search(x: number, y: number, scale: number, spread: number, fine = false) {
    let score = 0;
    for (const { points } of fine ? edges : landmarks) {
      const middle = points[3];
      const px = x + middle.x * scale;
      const py = y + middle.y * scale;
      if (px < -spread || py < -spread || px >= width + spread || py >= height + spread) continue;
      let sum = 0;
      const step = fine ? 1 : 3;
      for (let i = 0; i < points.length; i += step) {
        const point = points[i];
        const px = x + point.x * scale;
        const py = y + point.y * scale;
        if (spread) {
          const ix = Math.round(px);
          const iy = Math.round(py);
          if (ix >= 0 && ix < width && iy >= 0 && iy < height) sum += spreadBlue[iy * width + ix];
        } else sum += sample(px, py);
      }
      score += (sum / (fine ? points.length : 3)) ** 2;
    }
    if (score > best.score) best = { score, x, y, scale };
  }

  for (let ratio = 0.55; ratio <= 2.1; ratio += 0.025) {
    const offset = ratio > 1.09 ? 0.18 : 0.12;
    for (let x = 0.5 - offset; x <= 0.5 + offset; x += 0.009) {
      for (let y = 0.5 - offset; y <= 0.52 + offset; y += 0.009) search(width * x, height * y, fitScale * ratio, 2);
    }
  }

  const rough = best;
  best = { ...rough, score: 0 };
  for (let ds = -6; ds <= 6; ds++) {
    for (let dx = -6; dx <= 6; dx++) {
      for (let dy = -6; dy <= 6; dy++) search(rough.x + dx, rough.y + dy, rough.scale + fitScale * ds * 0.003, 0);
    }
  }

  if (best.score < 2) throw new Error('Could not align the allocated paths. Keep the Atlas center and more blue paths in view, and check the selected tree version.');

  const aligned = best;
  best = { ...aligned, score: 0 };
  for (let ds = -4; ds <= 4; ds++) {
    for (let dx = -4; dx <= 4; dx++) {
      for (let dy = -4; dy <= 4; dy++) search(aligned.x + dx * 0.25, aligned.y + dy * 0.25, aligned.scale + fitScale * ds * 0.0008, 0, true);
    }
  }

  const strong = new Set<number>();
  const possible = new Set<number>();
  for (const { edge, points } of edges) {
    const score = points.reduce((sum, point) => sum + sample(best.x + point.x * best.scale, best.y + point.y * best.scale), 0) / points.length;
    if (score < 0.22) continue;
    for (const node of [edge.a, edge.b]) {
      if (!selectable(tree, node.id)) continue;
      const x = best.x + (node.x - center.x) * best.scale;
      const y = best.y + (node.y - center.y) * best.scale;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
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
