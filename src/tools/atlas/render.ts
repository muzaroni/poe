import type { AtlasNode, Edge, Point, Tree } from './data';
import { defaultMasteryColor } from './mastery';
import type { Plan } from './planning';

export type Camera = Point & { scale: number };
export const colors = { allocated: '#85b8ff', desired: '#7ae095', excluded: '#ff6255', match: '#ebe8c7' };
const refundColor = '#ff6255';
const previewColor = '#7ae095';
const masteryFadeMs = 250;

export function traceEdge(path: Path2D, { a, b, arc }: Edge) {
  if (arc) {
    const start = Math.atan2(a.y - arc.y, a.x - arc.x);
    const end = Math.atan2(b.y - arc.y, b.x - arc.x);
    const delta = Math.atan2(Math.sin(end - start), Math.cos(end - start));
    const radius = Math.hypot(a.x - arc.x, a.y - arc.y);
    path.moveTo(a.x, a.y);
    path.arc(arc.x, arc.y, radius, start, start + delta, delta < 0);
    return;
  }
  path.moveTo(a.x, a.y);
  path.lineTo(b.x, b.y);
}

export async function loadArtwork(tree: Tree) {
  const files = new Set(Object.values(tree.sprites).map(sprite => sprite.filename));
  return new Map(await Promise.all([...files].map(async filename => {
    const image = new Image();
    image.src = tree.folder + filename;
    await image.decode();
    return [filename, image] as const;
  })));
}

type VisualState = {
  plan: Plan; matches: Set<number> | null; preview: number[]; refund: Set<number>;
  clusterHighlights: ReadonlySet<string>; hovered?: number; artwork: boolean; darkMode: boolean; optimizing: boolean;
  pinTarget?: number;
};

function blueShadowShade(red: number, blue: number) {
  return 1 - .78 * Math.max(0, Math.min(1, (blue - red) / 7));
}

function prepareBackdrop(tree: Tree, images: Map<string, HTMLImageElement>) {
  const sheet = tree.sprites.atlasBackground;
  const rect = sheet?.coords.AtlasPassiveBackground;
  const image = sheet && images.get(sheet.filename);
  if (!rect || !image) return null;
  // Filter once so panning and zooming only have to composite the finished art.
  const art = document.createElement('canvas');
  art.width = Math.min(2600, rect.w);
  art.height = Math.round(art.width * rect.h / rect.w);
  const ctx = art.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(image, rect.x, rect.y, rect.w, rect.h, 0, 0, art.width, art.height);
  // Key the slate-colored matte around the rim by hue and position so the
  // engravings and bronze shadows inside the disc keep their original detail.
  const frame = ctx.getImageData(0, 0, art.width, art.height);
  const pixels = frame.data;
  // Lift the input black point and bend the curve below the bright engravings.
  const bronzeCurve = Float32Array.from({ length: 256 }, (_, level) => {
    const blackPoint = 4;
    const highlightLevel = 64;
    if (level <= blackPoint) return 0;
    if (level >= highlightLevel) return 1;
    const normalized = (level - blackPoint) / (highlightLevel - blackPoint);
    return highlightLevel * normalized ** 1.36 / level;
  });
  for (let y = 0, i = 0; y < art.height; y++) {
    const dy = (y + .5) / art.height - .5;
    for (let x = 0; x < art.width; x++, i += 4) {
      const red = pixels[i], green = pixels[i + 1], blue = pixels[i + 2];
      const dx = (x + .5) / art.width - .5;
      if (dx * dx + dy * dy >= .4 ** 2) {
        const fromMatte = Math.max(Math.abs(red - 10), Math.abs(green - 11), Math.abs(blue - 20));
        pixels[i + 3] *= Math.max(0, Math.min(1, (fromMatte - 3) / 8));
      }
      const bronze = Math.max(0, Math.min(1, (red - blue) / 9));
      const shadow = 1 - bronze * (1 - bronzeCurve[red]);
      const navyShade = blueShadowShade(red, blue);
      pixels[i] = (red * 1.12 + 1) * navyShade * shadow;
      pixels[i + 1] = (green * 1.12 + 1) * navyShade * shadow;
      pixels[i + 2] = (blue * 1.04 + .5) * navyShade * shadow;
    }
  }
  ctx.putImageData(frame, 0, 0);
  return art;
}

function prepareGroupBackground(image: HTMLImageElement | undefined) {
  if (!image) return null;
  const art = document.createElement('canvas');
  art.width = image.naturalWidth;
  art.height = image.naturalHeight;
  const ctx = art.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0);
  const frame = ctx.getImageData(0, 0, art.width, art.height);
  const pixels = frame.data;
  for (let i = 0; i < pixels.length; i += 4) {
    const shade = blueShadowShade(pixels[i], pixels[i + 2]);
    pixels[i] *= shade;
    pixels[i + 1] *= shade;
    pixels[i + 2] *= shade;
  }
  ctx.putImageData(frame, 0, 0);
  return art;
}

function circle(path: Path2D, radius: number) {
  path.moveTo(radius, 0);
  path.arc(0, 0, radius, 0, Math.PI * 2);
}

function prepareNotableFrames(image: HTMLImageElement | undefined) {
  if (!image) return null;
  const frames = document.createElement('canvas');
  frames.width = image.naturalWidth;
  frames.height = image.naturalHeight;
  const ctx = frames.getContext('2d');
  if (!ctx) return null;
  ctx.filter = 'brightness(1.18)';
  ctx.drawImage(image, 0, 0);
  return frames;
}

export function makeRenderer(tree: Tree, images: Map<string, HTMLImageElement>, masteryColors: ReadonlyMap<string, string>) {
  const base = new Path2D();
  for (const edge of tree.edges) if (!edge.gateway) traceEdge(base, edge);
  const start = tree.nodes.get(tree.start)!;
  const { left, right, top, bottom } = tree.bounds;
  const radius = Math.max(start.x - left, right - start.x, start.y - top, bottom - start.y);
  // The texture has a small margin outside the painted ring.
  const backdropWidth = radius * 2.12;
  const backdrop = prepareBackdrop(tree, images);
  const groupSheet = tree.sprites.groupBackground;
  const groupBackground = prepareGroupBackground(groupSheet && images.get(groupSheet.filename));
  const frameSheet = tree.sprites.frame;
  const notableFrames = prepareNotableFrames(frameSheet && images.get(frameSheet.filename));
  const masteries = [...tree.nodes.values()].filter(node => node.kind === 'banner');
  const fades = new Map<string, { from: number; opacity: number; target: number; started: number }>();
  // The export combines the rings in one image. Split it at the dark gaps
  // between bands so each moving band can rotate over the stationary bronze.
  const fixed = new Path2D();
  fixed.rect(-.5, -.5, 1, 1);
  const bands = [
    { inner: .354, outer: .4, phase: 0, degreesPerSecond: 1.65 },
    { inner: .426, outer: .51, phase: -56, degreesPerSecond: -1.75 },
  ].map(band => {
    const mask = new Path2D();
    circle(mask, band.inner);
    circle(mask, band.outer);
    circle(fixed, band.inner);
    circle(fixed, band.outer);
    return { ...band, mask };
  });

  function paintBackdrop(ctx: CanvasRenderingContext2D, width: number, height: number, dpr: number, camera: Camera, artwork: boolean, seconds: number) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!artwork || !backdrop) return;
    ctx.translate(camera.x + start.x * camera.scale, camera.y + start.y * camera.scale);
    const drawnWidth = backdropWidth * camera.scale;
    ctx.scale(drawnWidth, drawnWidth * backdrop.height / backdrop.width);
    ctx.save();
    ctx.clip(fixed, 'evenodd');
    ctx.drawImage(backdrop, -.5, -.5, 1, 1);
    ctx.restore();
    for (const band of bands) {
      ctx.save();
      ctx.clip(band.mask, 'evenodd');
      ctx.rotate((band.phase + seconds * band.degreesPerSecond) * Math.PI / 180);
      ctx.drawImage(backdrop, -.5, -.5, 1, 1);
      ctx.restore();
    }
  }

  function paintTree(ctx: CanvasRenderingContext2D, width: number, height: number, dpr: number, camera: Camera, state: VisualState, now: number) {
    const { plan, matches, preview, refund, clusterHighlights, hovered, pinTarget, artwork, darkMode, optimizing } = state;
    let fading = false;
    for (const mechanic of clusterHighlights) {
      if (!fades.has(mechanic)) fades.set(mechanic, { from: 0, opacity: 0, target: 1, started: now });
    }
    for (const [mechanic, fade] of fades) {
      const target = Number(clusterHighlights.has(mechanic));
      if (target !== fade.target) {
        fade.from = fade.opacity;
        fade.target = target;
        fade.started = now;
      }
      const progress = Math.min(1, (now - fade.started) / masteryFadeMs);
      fade.opacity = fade.from + (fade.target - fade.from) * (progress * progress * (3 - 2 * progress));
      if (progress < 1) fading = true;
      else if (!target) fades.delete(mechanic);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.translate(camera.x, camera.y);
    ctx.scale(camera.scale, camera.scale);
    const left = -camera.x / camera.scale;
    const top = -camera.y / camera.scale;
    const right = left + width / camera.scale;
    const bottom = top + height / camera.scale;
    const visible = (x: number, y: number, margin: number) => x >= left - margin && x <= right + margin && y >= top - margin && y <= bottom + margin;
    function sprite(family: string, icon: string, x: number, y: number, source?: CanvasImageSource | null, scale = 2) {
      const sheet = tree.sprites[family];
      const rect = sheet?.coords[icon];
      const image = source ?? (sheet && images.get(sheet.filename));
      if (!rect || !image) return;
      ctx.drawImage(image, rect.x, rect.y, rect.w, rect.h,
        x - rect.w * scale / 2, y - rect.h * scale / 2, rect.w * scale, rect.h * scale);
    }
    if (artwork) {
      ctx.globalAlpha = darkMode ? .62 : .72;
      for (const group of tree.groups) {
        const background = group.background!;
        if (visible(group.x, group.y, 1000)) {
          sprite('groupBackground', background.image, group.x + (background.offsetX ?? 0), group.y + (background.offsetY ?? 0), groupBackground);
        }
      }
      ctx.globalAlpha = 1;
    }
    const allocated = (id: number) => id === tree.start || plan.allocated.has(id);
    const activeLines = new Path2D();
    const previewLines = new Path2D();
    const previewGateways = new Path2D();
    const refundLines = new Path2D();
    const refundGateways = new Path2D();
    const previewIndex = new Map(preview.map((id, i) => [id, i]));
    for (const edge of tree.edges) {
      const a = edge.a.id;
      const b = edge.b.id;
      const active = allocated(a) && allocated(b);
      const projected = Math.abs((previewIndex.get(a) ?? -2) - (previewIndex.get(b) ?? -2)) === 1;
      if (!active && !projected) continue;
      if (active && (refund.has(a) || refund.has(b))) traceEdge(edge.gateway ? refundGateways : refundLines, edge);
      else if (edge.gateway) {
        if (!active) traceEdge(previewGateways, edge);
      }
      else traceEdge(active ? activeLines : previewLines, edge);
    }
    const stroke = (path: Path2D, color: string, worldWidth: number, screenWidth: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(worldWidth, screenWidth / camera.scale);
      ctx.stroke(path);
    };
    for (const node of masteries) {
      const opacity = fades.get(node.mechanic)?.opacity ?? 0;
      const inspecting = node.id === hovered;
      if (!opacity && !inspecting) continue;
      const radius = Math.max(node.size * 1.04, 7.5 / camera.scale);
      const glowRadius = radius * 1.85;
      if (!visible(node.x, node.y, glowRadius)) continue;
      const color = masteryColors.get(node.mechanic) ?? defaultMasteryColor;
      if (opacity) {
        const glow = ctx.createRadialGradient(node.x, node.y, radius * .72, node.x, node.y, glowRadius);
        glow.addColorStop(0, color);
        glow.addColorStop(1, 'transparent');
        ctx.globalAlpha = .72 * opacity;
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(node.x, node.y, glowRadius, 0, Math.PI * 2);
        ctx.fill();
        const family = tree.sprites.masteryOverlay?.coords[node.icon] ? 'masteryOverlay' : 'mastery';
        const rect = tree.sprites[family]?.coords[node.icon];
        if (rect) {
          ctx.globalAlpha = opacity;
          const size = Math.max(node.size * 2.75, 19 / camera.scale);
          sprite(family, node.icon, node.x, node.y, undefined, size / Math.max(rect.w, rect.h));
        }
      }
      ctx.globalAlpha = Math.max(opacity, inspecting ? .68 : 0);
      const ring = new Path2D();
      ring.arc(node.x, node.y, radius, 0, Math.PI * 2);
      stroke(ring, color, 12, 2);
      ctx.globalAlpha = 1;
    }
    ctx.globalAlpha = darkMode ? .65 : 1;
    stroke(base, '#060b12b3', 17, 1);
    stroke(base, '#344b68', 10, .7);
    ctx.globalAlpha = 1;
    stroke(activeLines, '#2a4b75', 36, 2.3);
    stroke(activeLines, colors.allocated, 14, 1);
    ctx.setLineDash([Math.max(56, 3.5 / camera.scale), Math.max(26, 1.5 / camera.scale)]);
    stroke(previewLines, '#264d32', 38, 2.8);
    stroke(previewLines, previewColor, 19, 1.7);
    stroke(refundLines, '#702c25', 40, 3);
    stroke(refundLines, refundColor, 19, 1.7);
    stroke(previewGateways, previewColor, 19, 1.7);
    stroke(refundGateways, refundColor, 19, 1.7);
    ctx.setLineDash([]);

    for (const node of tree.nodes.values()) {
      if (!visible(node.x, node.y, node.size * 2)) continue;
      const active = allocated(node.id);
      const projected = previewIndex.has(node.id) && !active;
      const matched = matches?.has(node.id);
      const isFocused = node.id === hovered;
      const masteryOpacity = node.kind === 'banner' ? fades.get(node.mechanic)?.opacity ?? 0 : 0;
      const constraintColor = plan.excluded.has(node.id) ? colors.excluded : plan.desired.has(node.id) ? colors.desired : undefined;
      const marker = refund.has(node.id) ? refundColor : projected ? previewColor : constraintColor;
      const attentionRing = !projected && (isFocused || (matched && !fades.has(node.mechanic)))
        && !(node.kind === 'banner' && (masteryOpacity || isFocused));
      const dimmed = (darkMode || matches !== null) && !matched && !active && !marker && !isFocused && !masteryOpacity;
      ctx.globalAlpha = dimmed ? .38 : 1;
      if (node.kind === 'start') {
        sprite('startNode', 'AtlasPassiveSkillScreenStart', node.x, node.y);
      } else if (node.kind === 'banner') {
        if (!matched && !isFocused) ctx.globalAlpha *= .84;
        ctx.globalAlpha *= 1 - masteryOpacity;
        sprite('mastery', node.icon, node.x, node.y);
      } else {
        const on = active ? 'Active' : 'Inactive';
        const frame = active ? 'Allocated' : 'Unallocated';
        const family = node.kind === 'small' ? 'normal' : node.kind === 'gateway' ? 'wormhole' : node.kind;
        const frameKey = node.kind === 'small' ? active ? 'PSSkillFrameActive' : 'PSSkillFrame'
          : family[0].toUpperCase() + family.slice(1) + 'Frame' + frame;
        sprite(family + on, node.kind === 'gateway' ? 'Wormhole' : node.icon, node.x, node.y);
        sprite('frame', frameKey, node.x, node.y, node.kind === 'notable' && !active ? notableFrames : undefined);
      }
      ctx.globalAlpha = 1;
      if (node.id === pinTarget) {
        const ring = new Path2D();
        ring.arc(node.x, node.y, Math.max(node.size * .58 + 9, 4.5 / camera.scale), 0, Math.PI * 2);
        stroke(ring, colors.desired, 19, 2);
      } else if (marker || attentionRing) {
        const radius = node.size * .58 + (matched ? 23 : 9);
        const ring = new Path2D();
        if (optimizing && constraintColor && marker === constraintColor) {
          const markerRadius = Math.max(radius + 7, 4.5 / camera.scale);
          ring.arc(node.x, node.y, markerRadius, 0, Math.PI * 2);
          ctx.save();
          ctx.shadowColor = constraintColor;
          ctx.shadowBlur = dpr * Math.max(5, Math.min(12, markerRadius * camera.scale * .7));
          stroke(ring, constraintColor, 19, isFocused || matched ? 2.6 : 2.15);
          ctx.restore();
        } else {
          ring.arc(node.x, node.y, radius, 0, Math.PI * 2);
          stroke(ring, marker ?? colors.match, 12, isFocused || matched ? 1.6 : 1.25);
        }
      }
    }
    return fading;
  }
  return { paintTree, paintBackdrop, hasBackdrop: backdrop !== null };
}

export function hitNode(tree: Tree, x: number, y: number, scale: number): AtlasNode | undefined {
  let best: AtlasNode | undefined;
  let distance = Infinity;
  for (const node of tree.nodes.values()) {
    const d = Math.hypot(x - node.x, y - node.y);
    if (d <= Math.max(node.size * .56, 5 / scale) && d < distance) {
      distance = d;
      best = node;
    }
  }
  return best;
}
