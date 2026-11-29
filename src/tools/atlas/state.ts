import { isVariant, latest, selectable, versions, type Tree, type Variant } from './data';
import { emptyPlan, type Plan } from './planning';

export type Snapshot = { version: string; variant: Variant; plan: Plan };
type SavedTree = { id: string; name: string; version: string; variant: Variant; code: string; points?: number };
export type { SavedTree };
export type Preferences = { collapsed: boolean; mode: 'manual' | 'optimize'; darkMode: boolean; artwork: boolean; animateArtwork: boolean; preview: boolean; effort: 'fast' | 'balanced'; textSize: number };
export const defaultPreferences: Preferences = { collapsed: false, mode: 'manual', darkMode: false, artwork: true, animateArtwork: true, preview: true, effort: 'balanced', textSize: 100 };
export const textSizeRange = { min: 85, max: 140, step: 5 };

export function readLocal<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(`muzaroni.atlas.${key}`) ?? 'null') ?? fallback; }
  catch { return fallback; }
}

export function writeLocal(key: string, value: unknown) {
  try { localStorage.setItem(`muzaroni.atlas.${key}`, JSON.stringify(value)); return true; }
  catch { return false; }
}

// URL-safe Base64 and big-endian IDs follow Path of Pathing's SkillTreeCodec.
// The native format includes node sets, budget and selected effects.
const toCode = (bytes: number[]) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function fromCode(code: string) {
  if (!/^[\w-]+={0,2}$/.test(code) || code.length > 16000) throw new Error('Invalid Atlas link encoding.');
  return Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), value => value.charCodeAt(0));
}
const word = (bytes: number[], value: number) => bytes.push(value >>> 8, value & 255);
const sorted = (ids: Set<number>) => [...ids].sort((a, b) => a - b);

const bitmapMarker = 0xffff;
// Published tree snapshots provide the fixed ID order used by compact links.
const nodeOrder = (tree: Tree) => [...tree.nodes.keys()].filter(id => selectable(tree, id)).sort((a, b) => a - b);
const graphAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function encodeSets(plan: Plan, tree?: Tree) {
  const bytes: number[] = [];
  const order = tree && nodeOrder(tree);
  const bitmapSize = order ? Math.ceil(order.length / 8) : 0;
  word(bytes, plan.budget);
  for (const ids of [plan.allocated, plan.desired, plan.excluded]) {
    if (tree && order && bitmapSize < ids.size * 2 && [...ids].every(id => selectable(tree, id))) {
      word(bytes, bitmapMarker);
      const bitmap = new Uint8Array(bitmapSize);
      order.forEach((id, index) => {
        if (ids.has(id)) bitmap[index >>> 3] |= 1 << (index & 7);
      });
      bytes.push(...bitmap);
    } else {
      word(bytes, ids.size);
      for (const id of sorted(ids)) word(bytes, id);
    }
  }
  if (!tree) word(bytes, 0); // Reserved legacy lock count.
  word(bytes, plan.effects.size);
  for (const [id, effect] of [...plan.effects].sort(([a], [b]) => a - b)) {
    word(bytes, id);
    word(bytes, effect);
  }
  return `${tree ? 'm2' : 'm1'}.${toCode(bytes)}`;
}

function walkAllocations(tree: Tree, isAllocated: (id: number) => boolean) {
  const seen = new Set([tree.start]);
  const queue = [tree.start];
  for (const id of queue) {
    const neighbors = [...(tree.neighbors.get(id) ?? [])].sort((a, b) => a - b);
    for (const neighbor of neighbors) {
      if (seen.has(neighbor) || !selectable(tree, neighbor)) continue;
      seen.add(neighbor);
      if (isAllocated(neighbor)) queue.push(neighbor);
    }
  }
  return new Set(queue.slice(1));
}

export function encode(plan: Plan, tree?: Tree) {
  const sets = encodeSets(plan, tree);
  if (!tree) return sets;

  let bits = 0;
  let digit = 0;
  let graph = 'm3.';
  const visited = walkAllocations(tree, id => {
    const allocated = plan.allocated.has(id);
    if (allocated) digit |= 1 << (bits % 6);
    if (++bits % 6 === 0) {
      graph += graphAlphabet[digit];
      digit = 0;
    }
    return allocated;
  });
  if (!bits || visited.size !== plan.allocated.size) return sets;
  if (bits % 6) graph += graphAlphabet[digit];
  if (plan.budget !== tree.budget || plan.desired.size || plan.excluded.size || plan.effects.size) {
    graph += `.${encodeSets({ ...plan, allocated: new Set() }, tree).slice(3)}`;
  }
  return graph.length < sets.length ? graph : sets;
}

function decodeGraph(code: string, tree: Tree): Plan {
  if (code.length > 16000 || !/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?$/.test(code.slice(3))) {
    throw new Error('Invalid Atlas graph encoding.');
  }
  const [graph, extras] = code.slice(3).split('.');
  let bits = 0;
  const allocated = walkAllocations(tree, () => {
    if (bits >= graph.length * 6) throw new Error('Incomplete Atlas link.');
    const digit = graphAlphabet.indexOf(graph[Math.floor(bits / 6)]);
    return !!(digit & (1 << (bits++ % 6)));
  });
  const remainder = bits % 6;
  if (Math.ceil(bits / 6) !== graph.length || (remainder && graphAlphabet.indexOf(graph.at(-1)!) >>> remainder)) {
    throw new Error('Unexpected data in Atlas link.');
  }
  const plan = extras ? decode(`m2.${extras}`, tree) : emptyPlan(tree.budget);
  if (plan.allocated.size) throw new Error('Unexpected allocations in Atlas link settings.');
  return { ...plan, allocated };
}

function reader(bytes: Uint8Array) {
  let offset = 0;
  const byte = () => {
    if (offset >= bytes.length) throw new Error('Incomplete Atlas link.');
    return bytes[offset++];
  };
  const short = () => byte() * 256 + byte();
  const ids = (count: number) => {
    if (count > (bytes.length - offset) / 2) throw new Error('Incomplete Atlas node list.');
    return Array.from({ length: count }, short);
  };
  const end = () => {
    if (offset !== bytes.length) throw new Error('Unexpected data in Atlas link.');
  };
  return { byte, short, ids, end };
}

export function decode(code: string, tree?: Tree): Plan {
  if (code.startsWith('m3.')) {
    if (!tree) throw new Error('A compact Atlas link needs its tree version.');
    return decodeGraph(code, tree);
  }
  const compact = code.startsWith('m2.');
  if (!compact && !code.startsWith('m1.')) throw new Error('Unsupported Muzaroni link format.');
  if (compact && !tree) throw new Error('A compact Atlas link needs its tree version.');
  const r = reader(fromCode(code.slice(3)));
  const plan = emptyPlan(r.short());
  if (plan.budget < 1 || plan.budget > 1000) throw new Error('Invalid point budget.');
  const order = compact && tree ? nodeOrder(tree) : undefined;
  for (const ids of [plan.allocated, plan.desired, plan.excluded]) {
    const count = r.short();
    if (order && count === bitmapMarker) {
      for (let start = 0; start < order.length; start += 8) {
        const bits = r.byte();
        for (let bit = 0; bit < 8; bit++) {
          if (!(bits & (1 << bit))) continue;
          const id = order[start + bit];
          if (id === undefined) throw new Error('Invalid Atlas node bitmap.');
          ids.add(id);
        }
      }
    } else {
      for (const id of r.ids(count)) ids.add(id);
    }
  }
  if (!compact) r.ids(r.short()); // Read the legacy locks so older links and saves still load.
  const effects = r.short();
  for (let i = 0; i < effects; i++) plan.effects.set(r.short(), r.short());
  r.end();
  return plan;
}

export function readLocation(url: URL) {
  const version = url.searchParams.get('v') ?? latest;
  const variant = url.searchParams.get('variant') ?? 'league';
  if (!versions.includes(version) || !isVariant(variant)) throw new Error('This Atlas tree version or variant is unavailable.');
  return { version, variant, code: url.hash.slice(1) };
}

export function shareUrl(url: URL, snapshot: Snapshot, tree?: Tree) {
  const result = new URL(url);
  result.searchParams.set('v', snapshot.version);
  if (snapshot.variant === 'league') result.searchParams.delete('variant');
  else result.searchParams.set('variant', snapshot.variant);
  result.hash = encode(snapshot.plan, tree);
  return result.toString();
}

function externalV6(code: string, targets: boolean, budget: number) {
  const r = reader(fromCode(code));
  if (r.short() !== 0 || r.short() !== 6 || r.byte() !== 0 || r.byte() !== 0) {
    throw new Error('Only version 6 PoE1 Atlas links are supported for this importer.');
  }
  const plan = emptyPlan(budget);
  const count = r.byte();
  if (targets) {
    const desired = r.byte();
    const excluded = r.byte();
    if (count !== (desired + excluded + 1) % 256) throw new Error('Invalid Path of Pathing target counts.');
    plan.desired = new Set(r.ids(desired));
    plan.excluded = new Set(r.ids(excluded));
    const root = r.short();
    const endCount = r.byte();
    if (endCount !== 0) throw new Error('This Path of Pathing link includes unsupported extension data.');
    const effects = r.byte();
    if (effects !== 0) throw new Error('This Path of Pathing target link includes unsupported passive effects.');
    r.end();
    return { plan, root, targets };
  }
  plan.allocated = new Set(r.ids(count));
  const extended = r.byte();
  if (extended !== 0) throw new Error('This link includes non-Atlas extension data.');
  const effects = r.byte();
  for (let i = 0; i < effects; i++) {
    const effect = r.short();
    plan.effects.set(r.short(), effect);
  }
  r.end();
  return { plan, root: undefined, targets };
}

export function officialUrl(plan: Plan) {
  if (plan.allocated.size > 255) throw new Error('The official link format supports up to 255 allocated nodes.');
  const bytes = [0, 0, 0, 6, 0, 0, plan.allocated.size];
  for (const id of sorted(plan.allocated)) word(bytes, id);
  bytes.push(0, plan.effects.size);
  for (const [id, effect] of plan.effects) { word(bytes, effect); word(bytes, id); }
  return `https://www.pathofexile.com/fullscreen-atlas-skill-tree/${toCode(bytes)}`;
}

type ImportedTree = { compact: ReturnType<typeof readLocation> }
  | { snapshot: Snapshot; targets: boolean; root: number | undefined };

export function parseImport(input: string, current: Snapshot, defaultBudget: number): ImportedTree {
  const value = input.trim();
  const own = (version: string, variant: Variant, code: string) => ({ snapshot: { version, variant, plan: decode(code) }, targets: false, root: undefined });
  if (/^#?m[123]\./.test(value)) {
    const code = value.replace(/^#/, '');
    return !code.startsWith('m1.')
      ? { compact: { version: current.version, variant: current.variant, code } }
      : own(current.version, current.variant, code);
  }
  if (/^[\w-]+={0,2}$/.test(value)) {
    const external = externalV6(value, false, defaultBudget);
    return { ...external, snapshot: { version: current.version, variant: current.variant, plan: external.plan } };
  }
  let url: URL;
  try { url = new URL(value); }
  catch { throw new Error('Paste a Muzaroni, official Atlas, Path of Pathing or compatible PoE Planner link.'); }
  if (/\/atlas\/?$/.test(url.pathname) && /^#m[123]\./.test(url.hash)) {
    const location = readLocation(url);
    if (!location.code.startsWith('m1.')) return { compact: location };
    return own(location.version, location.variant, location.code);
  }
  const host = url.hostname.replace(/^www\./, '');
  const official = host === 'pathofexile.com' ? url.pathname.match(/^\/(?:fullscreen-)?atlas-skill-tree\/(?:(\d+\.\d+\.\d+[a-z]?)\/)?([\w=-]+)\/?$/) : null;
  const pathing = host === 'pathofpathing.com' ? url.searchParams.get('v')?.match(/^(\d+\.\d+\.\d+[a-z]?)-atlas(-league)?$/) : null;
  const planner = host === 'poeplanner.com' ? url.pathname.match(/^\/atlas-tree\/([\w=-]+)\/?$/) : null;
  if (!official && !pathing && !planner) throw new Error('This planner link format is unsupported.');
  const version = official?.[1] ?? pathing?.[1] ?? current.version;
  if (!versions.includes(version)) throw new Error(`Atlas version ${version} is unavailable.`);
  const variant = pathing ? pathing[2] ? 'league' : 'standard' : current.variant;
  const external = externalV6(official?.[2] ?? planner?.[1] ?? url.hash.slice(1), !!pathing, defaultBudget);
  return { ...external, snapshot: { version, variant, plan: external.plan } as Snapshot };
}
