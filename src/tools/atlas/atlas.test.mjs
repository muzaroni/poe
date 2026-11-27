import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { prepareTree } from './data';
import { connected, deallocate, emptyPlan, optimize, routesFrom, validatePlan } from './planning';
import { decode, encode, officialUrl, parseImport, readLocation, shareUrl } from './state';
import { summarize } from './statistics';

const data = JSON.parse(readFileSync(new URL('../../../public/data/atlas/3.30.0/league.json', import.meta.url), 'utf8'));
const tree = prepareTree(data, '3.30.0', 'league');
const first = tree.neighbors.get(tree.start)[0];
const target = 121; // Vivid Memories in the official 3.30.0 export.
const baseUrl = new URL('https://muzaroni.github.io/poe/atlas/');

describe('Atlas statistics', () => {
  it('totals repeating map and Ore Deposit modifiers from the Atlas export', () => {
    const withModifier = (text, count) => [...tree.nodes.values()].filter(node => node.stats.includes(text)).slice(0, count).map(node => node.id);
    const allocated = new Set([
      ...withModifier('2% increased Maps found in your Maps', 8),
      ...withModifier('Your Maps have +8% chance to contain Ore Deposits', 2),
    ]);
    const result = summarize(tree, { ...emptyPlan(tree.budget), allocated });
    expect(result.find(section => section.title === 'General maps').rows.map(row => row.amount?.value)).toEqual([16]);
    expect(result.find(section => section.title === 'Settlers of Kalguur').rows.map(row => row.amount)).toEqual([
      { before: 'Your Maps have ', after: ' chance to contain Ore Deposits', value: 16, showPlus: true },
    ]);
  });

  it('combines additive effects with the same wording and keeps different effects separate', () => {
    const base = 'Your Maps have +8% chance to contain Ore Deposits';
    const conditional = '5% increased Maps found in your Maps for each Explicit Modifier';
    const special = 'Your Maps have +50% Surpassing Chance to contain a Strongbox';
    const notes = [conditional, conditional, special, special, '2% more Maps found in your Maps', '2% reduced Maps found in your Maps'];
    const nodes = new Map(notes.map((text, i) => [i + 1, { kind: 'small', mechanic: 'General maps', name: 'Test passive', stats: [text], effects: [] }]));
    nodes.set(10, { kind: 'small', mechanic: 'Settlers of Kalguur', name: 'Ore Chance', stats: [base], effects: [] });
    const mergedWorlds = [...tree.nodes.values()].find(node => node.name === 'Merged Worlds');
    const oreEffect = mergedWorlds.effects.find(effect => effect.stats.some(text => text.includes('Ore Deposits')));
    nodes.set(mergedWorlds.id, mergedWorlds);
    const plan = { ...emptyPlan(tree.budget), allocated: new Set([mergedWorlds.id, ...nodes.keys()]), effects: new Map([[mergedWorlds.id, oreEffect.effect]]) };
    const result = summarize({ ...tree, nodes }, plan);
    expect(result.find(section => section.title === 'Settlers of Kalguur').rows.map(row => row.amount?.value)).toEqual([28]);
    expect(result.flatMap(section => section.rows).filter(row => row.text === conditional)).toHaveLength(2);
    expect(result.flatMap(section => section.rows).filter(row => row.text === special && !row.amount)).toHaveLength(2);
    expect(result.find(section => section.title === 'General maps').rows.map(row => row.amount?.after ?? row.text))
      .toEqual([special, special, '2% more Maps found in your Maps', ' reduced Maps found in your Maps']);
  });
});

describe('Atlas routing with the official tree', () => {
  it('positions the full export and keeps all playable passives reachable', () => {
    expect(tree.nodes.size).toBe(1116);
    expect(tree.start).toBe(29045);
    expect(tree.budget).toBe(150);
    expect(routesFrom(tree, new Set(), new Set()).distance.size).toBe(967);
    expect(tree.edges.filter(edge => edge.gateway)).toHaveLength(2);
  });

  it('blocks refunds that would disconnect locked passives', () => {
    const route = routesFrom(tree, new Set(), new Set()).path(target).path;
    const plan = { ...emptyPlan(tree.budget), allocated: new Set(route), locked: new Set([target]) };
    expect(route.length).toBeGreaterThan(1);
    expect(deallocate(tree, plan, route[0])).toBeNull();
    const refunded = deallocate(tree, { ...plan, locked: new Set() }, route[0]);
    expect(refunded.allocated.size).toBeLessThan(plan.allocated.size);
    expect(connected(tree, refunded.allocated)).toEqual(refunded.allocated);
  });

  it('connects required passives without using exclusions and detects blocked routes', () => {
    const plan = { ...emptyPlan(tree.budget), allocated: new Set([first]), locked: new Set([first]), desired: new Set([target]) };
    const route = routesFrom(tree, plan.allocated, plan.excluded).path(target).path;
    plan.excluded.add(route[0]);
    const result = optimize(tree, plan, 'balanced');
    expect(result.allocated.has(first) && result.allocated.has(target)).toBe(true);
    expect(result.allocated.has(route[0])).toBe(false);
    expect(validatePlan(tree, result)).toBe(result);
    expect(optimize(tree, { ...plan, locked: new Set(), excluded: new Set(tree.neighbors.get(tree.start)) }, 'balanced')).toBeNull();
  });
});

describe('Atlas share codes', () => {
  it('restores allocated IDs, constraints, budget, variant and effects exactly', () => {
    const effectNode = tree.nodes.get(712);
    const plan = {
      ...emptyPlan(104),
      allocated: new Set(routesFrom(tree, new Set(), new Set()).path(effectNode.id).path),
      desired: new Set([target]), locked: new Set([effectNode.id]), effects: new Map([[effectNode.id, effectNode.effects[0].effect]]),
    };
    plan.excluded.add(tree.neighbors.get(tree.start).find(id => !plan.allocated.has(id)));
    const url = new URL(shareUrl(baseUrl, { version: tree.version, variant: 'standard', plan }));
    const { version, variant, code } = readLocation(url);
    expect([version, variant]).toEqual(['3.30.0', 'standard']);
    expect(validatePlan(tree, decode(code))).toEqual(plan);
    expect(encode(decode(code))).toBe(code);
    expect(() => decode(code.slice(0, -5))).toThrow();
  });

  it('imports the official v6 allocation format without reoptimizing', () => {
    const plan = { ...emptyPlan(tree.budget), allocated: new Set([first]) };
    const snapshot = { version: tree.version, variant: tree.variant, plan };
    const imported = parseImport(officialUrl(plan), snapshot, tree.budget);
    expect(imported.snapshot.plan).toEqual(plan);
    expect(imported.targets).toBe(false);
  });

  it('recognizes a Path of Pathing v6 target link', () => {
    const code = Buffer.from([0, 0, 0, 6, 0, 0, 2, 1, 0, target >>> 8, target & 255, tree.start >>> 8, tree.start & 255, 0, 0]).toString('base64url');
    const plan = emptyPlan(tree.budget);
    const imported = parseImport(`https://pathofpathing.com/?v=3.30.0-atlas#${code}`, { version: tree.version, variant: tree.variant, plan }, tree.budget);
    expect(imported.targets).toBe(true);
    expect(imported.root).toBe(tree.start);
    expect(imported.snapshot.variant).toBe('standard');
    expect(imported.snapshot.plan.desired).toEqual(new Set([target]));
  });
});
