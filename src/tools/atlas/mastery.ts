import type { Tree } from './data';

export const defaultMasteryColor = '#85a9ef';

export function sampleMasteryColors(tree: Tree, images: ReadonlyMap<string, HTMLImageElement>) {
  const colors = new Map<string, string>();
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!context) return colors;
  const size = 48;
  context.canvas.width = context.canvas.height = size;
  for (const [mechanic, icon] of tree.clusterIcons) {
    const overlay = tree.sprites.masteryOverlay;
    const sheet = overlay?.coords[icon] ? overlay : tree.sprites.mastery;
    const rect = sheet?.coords[icon];
    const image = sheet && images.get(sheet.filename);
    if (!rect || !image) continue;
    context.clearRect(0, 0, size, size);
    context.drawImage(image, rect.x, rect.y, rect.w, rect.h, 0, 0, size, size);
    const pixels = context.getImageData(0, 0, size, size).data;
    const hues = Array.from({ length: 13 }, () => ({ weight: 0, red: 0, green: 0, blue: 0 }));
    for (let i = 0; i < pixels.length; i += 4) {
      const x = i / 4 % size + .5 - size / 2;
      const y = Math.floor(i / 4 / size) + .5 - size / 2;
      if (x * x + y * y > (size * .32) ** 2 || pixels[i + 3] < 120) continue;
      const [red, green, blue] = [pixels[i], pixels[i + 1], pixels[i + 2]];
      const light = .30 * red + .55 * green + .15 * blue;
      if (light < 65) continue;
      const chroma = Math.max(red, green, blue) - Math.min(red, green, blue);
      const angle = Math.atan2(Math.sqrt(3) * (green - blue), 2 * red - green - blue);
      const hue = hues[chroma < 24 ? 12 : (Math.round(angle * 6 / Math.PI) + 12) % 12];
      // Favor the lit constellation over the navy backing and rim of the sprite.
      const weight = (light - 65) ** 2;
      hue.weight += weight;
      hue.red += red * weight;
      hue.green += green * weight;
      hue.blue += blue * weight;
    }
    const best = hues.reduce((a, b) => a.weight >= b.weight ? a : b);
    if (best.weight) {
      const sampled = [best.red, best.green, best.blue].map(sum => sum / best.weight);
      const peak = Math.max(...sampled);
      const saturation = best === hues[12] ? 1 : 1.8;
      const channels = sampled.map(channel => Math.round(Math.max(0, Math.max(238, peak) - (peak - channel) * saturation)));
      colors.set(mechanic, `rgb(${channels.join(', ')})`);
    }
  }
  return colors;
}
