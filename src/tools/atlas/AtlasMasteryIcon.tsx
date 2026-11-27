import type { CSSProperties } from 'react';
import type { Tree } from './data';
import { defaultMasteryColor } from './mastery';

export function masteryTint(color = defaultMasteryColor) {
  return { '--atlas-mastery-color': color } as CSSProperties;
}

export default function AtlasMasteryIcon({ tree, icon }: { tree: Tree; icon: string }) {
  const overlay = tree.sprites.masteryOverlay;
  const sheet = overlay?.coords[icon] ? overlay : tree.sprites.mastery;
  const rect = sheet?.coords[icon];
  if (!rect) return null;
  const scale = 28 / Math.max(rect.w, rect.h);
  return <span className="atlas-mastery-icon" aria-hidden="true" style={{
    width: rect.w * scale, height: rect.h * scale,
    backgroundImage: `url("${tree.folder + sheet.filename}")`,
    backgroundPosition: `${-rect.x * scale}px ${-rect.y * scale}px`,
    backgroundSize: `${sheet.w * scale}px ${sheet.h * scale}px`,
  }}/>;
}
