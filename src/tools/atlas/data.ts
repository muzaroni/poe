export type Variant = 'league' | 'standard';
export type Kind = 'start' | 'small' | 'notable' | 'keystone' | 'gateway' | 'banner';
export type Point = { x: number; y: number };
type Rect = Point & { w: number; h: number };
type Sprite = { filename: string; w: number; h: number; coords: Record<string, Rect> };
export type Effect = { effect: number; stats: string[] };
type RawNode = {
  name?: string; icon?: string; group: number; orbit: number; orbitIndex: number;
  in: string[]; out: string[]; stats?: string[]; reminderText?: string[]; flavourText?: string[];
  isNotable?: boolean; isKeystone?: boolean; isMastery?: boolean; isWormhole?: boolean;
  variantEffects?: Effect[];
  connections?: { to: string; orbit: number; orbitX?: number; orbitY?: number }[];
};
type Group = Point & { nodes: string[]; background?: { image: string; offsetX?: number; offsetY?: number } };
type Export = {
  groups: Record<string, Group>; nodes: Record<string, RawNode>; sprites: Record<string, Sprite>;
  points: { totalPoints: number }; constants: { skillsPerOrbit: number[]; orbitRadii: number[] };
};
export type AtlasNode = Point & {
  id: number; name: string; kind: Kind; icon: string; mechanic: string; keywords: string;
  stats: string[]; reminder: string[]; effects: Effect[]; group: number; orbit: number; size: number;
};
export type Edge = { a: AtlasNode; b: AtlasNode; arc?: Point; gateway: boolean };
export type Tree = ReturnType<typeof prepareTree>;

export const versions = ['3.30.0c', '3.30.0'];
export const latest = versions[0];
export const variantLabels: Record<Variant, string> = { league: 'League', standard: 'Standard' };

export function isVariant(value: unknown): value is Variant {
  return value === 'league' || value === 'standard';
}

export function cleanText(text: string) {
  return text.replace(/\[([^\]|]+)(?:\|([^\]]+))?\]/g, (_, key, label) => label ?? key.replace(/([a-z])([A-Z])/g, '$1 $2'));
}

const general = 'General maps';
const titleKey = (icon: string) => icon.split('/').at(-1)?.replace(/\.png$/i, '') ?? '';

// Orbit tables and positioning from Path of Pathing, models/SkillTreeData.ts
// and models/SkillNode.ts. See public/data/atlas/LICENSE-path-of-pathing.txt.
const angleTables: Record<number, number[]> = {
  16: [0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330],
  40: [0, 10, 20, 30, 40, 45, 50, 60, 70, 80, 90, 100, 110, 120, 130, 135, 140, 150, 160, 170, 180, 190, 200, 210, 220, 225, 230, 240, 250, 260, 270, 280, 290, 300, 310, 315, 320, 330, 340, 350],
};
const kindSizes: Record<Kind, number> = { start: 220, small: 70, notable: 100, keystone: 138, gateway: 138, banner: 100 };
const bannerAliases: Record<string, string> = { Sentinek: 'Sentinel', AzmeriForest: 'Wildwood', Alva: 'Alva Temple', Jun: 'Jun Syndicate', CleansingFire: 'Exarch Eldritch', Tangle: 'Eater Eldritch' };

export function prepareTree(data: Export, version: string, variant: Variant, folder = '') {
  const start = Number(data.nodes.root.out[0]);
  const nodes = new Map<number, AtlasNode>();
  const banners = new Map<number, string>();
  const clusterIcons = new Map<string, string>();
  const prefixes = new Map<string, string>();
  for (const node of Object.values(data.nodes)) {
    if (!node.isMastery || !node.name || !node.icon) continue;
    const token = titleKey(node.icon).replace('AtlasPassiveMastery', '');
    banners.set(node.group, node.name);
    clusterIcons.set(node.name, node.icon);
    prefixes.set(token, node.name);
  }
  const iconPrefixes = [...prefixes].sort(([a], [b]) => b.length - a.length);
  for (const [id, raw] of Object.entries(data.nodes)) {
    const group = data.groups[raw.group];
    if (!group) continue;
    const kind: Kind = Number(id) === start ? 'start' : raw.isMastery ? 'banner' : raw.isWormhole ? 'gateway' : raw.isKeystone ? 'keystone' : raw.isNotable ? 'notable' : 'small';
    const count = data.constants.skillsPerOrbit[raw.orbit];
    const radius = data.constants.orbitRadii[raw.orbit];
    const angle = (angleTables[count]?.[raw.orbitIndex] ?? (360 * raw.orbitIndex / count)) * Math.PI / 180;
    const icon = raw.icon ?? '';
    const key = titleKey(icon);
    const match = iconPrefixes.find(([prefix]) => key.startsWith(prefix) || key.startsWith(`Atlas${prefix}`) || (prefix === 'Sentinek' && key.startsWith('Sentinel')));
    const mechanic = banners.get(raw.group) ?? match?.[1] ?? general;
    const stats = (raw.stats ?? []).map(cleanText);
    const effects = (raw.variantEffects ?? []).map(effect => ({ ...effect, stats: effect.stats.map(cleanText) }));
    const name = raw.name || (kind === 'start' ? 'Atlas starting point' : 'Atlas passive');
    const reminder = [...(raw.reminderText ?? []), ...(raw.flavourText ?? [])].map(cleanText);
    const keywords = [name, mechanic, key, match && bannerAliases[match[0]], ...stats, ...reminder, ...effects.flatMap(effect => effect.stats)].filter(Boolean).join(' ').toLowerCase();
    nodes.set(Number(id), { id: Number(id), name, kind, icon, mechanic, keywords, stats, reminder, effects,
      group: raw.group, orbit: raw.orbit, size: kindSizes[kind],
      x: group.x + radius * Math.sin(angle), y: group.y - radius * Math.cos(angle) });
  }
  const edges: Edge[] = [];
  const neighbors = new Map<number, number[]>();
  const seen = new Set<string>();
  const edgeKey = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`;
  for (const node of nodes.values()) {
    const raw = data.nodes[node.id];
    for (const id of [...raw.out, ...raw.in]) {
      const other = nodes.get(Number(id));
      if (!other || node.kind === 'banner' || other.kind === 'banner') continue;
      const key = edgeKey(node.id, other.id);
      if (seen.has(key)) continue;
      seen.add(key);
      const override = raw.connections?.find(connection => connection.to === id)
        ?? data.nodes[id].connections?.find(connection => connection.to === String(node.id));
      const sameOrbit = node.orbit > 0 && node.group === other.group && node.orbit === other.orbit;
      let arc: Point | undefined;
      if (override) {
        // Orbit 0 explicitly overrides the default arc with a straight connection.
        const { orbit, orbitX, orbitY } = override;
        if (orbit > 0 && orbitX !== undefined && orbitY !== undefined && Number.isFinite(orbitX) && Number.isFinite(orbitY)) {
          arc = { x: orbitX, y: orbitY };
        }
      } else if (sameOrbit) {
        arc = data.groups[node.group];
      }
      edges.push({ a: node, b: other, arc, gateway: node.kind === 'gateway' && other.kind === 'gateway' });
      neighbors.set(node.id, [...(neighbors.get(node.id) ?? []), other.id]);
      neighbors.set(other.id, [...(neighbors.get(other.id) ?? []), node.id]);
    }
  }
  const positioned = [...nodes.values()];
  const bounds = {
    left: Math.min(...positioned.map(node => node.x - node.size)), right: Math.max(...positioned.map(node => node.x + node.size)),
    top: Math.min(...positioned.map(node => node.y - node.size)), bottom: Math.max(...positioned.map(node => node.y + node.size)),
  };
  if (!nodes.has(start)) throw new Error('The export is missing its Atlas starting point.');
  return { version, variant, folder, nodes, edges, neighbors, bounds, start, budget: data.points.totalPoints,
    groups: Object.values(data.groups).filter(group => group.background), sprites: data.sprites,
    clusterIcons,
    mechanics: [...new Set(positioned.map(node => node.mechanic))].sort((a, b) => a.localeCompare(b)) };
}

export async function loadTree(base: string, version: string, variant: Variant, signal: AbortSignal) {
  const folder = `${base}data/atlas/${version}/`;
  const response = await fetch(`${folder}${variant}.json`, { signal });
  if (!response.ok) throw new Error('Could not load the Atlas tree data.');
  return prepareTree(await response.json(), version, variant, folder);
}

export function selectable(tree: Tree, id: number) {
  const node = tree.nodes.get(id);
  return !!node && node.kind !== 'start' && node.kind !== 'banner';
}
