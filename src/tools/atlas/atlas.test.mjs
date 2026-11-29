import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { latest, prepareTree } from './data';
import { connected, cycleOptimizerNode, deallocate, emptyPlan, optimize, routesFrom, validatePlan } from './planning';
import { traceEdge } from './render';
import { decode, encode, officialUrl, parseImport, readLocation, shareUrl } from './state';
import { formatStat, summarize } from './statistics';

const data = JSON.parse(readFileSync(new URL('../../../public/data/atlas/3.30.0/league.json', import.meta.url), 'utf8'));
const tree = prepareTree(data, '3.30.0', 'league');
const first = tree.neighbors.get(tree.start)[0];
const target = 121; // Vivid Memories in the official 3.30.0 export.
const baseUrl = new URL('https://muzaroni.github.io/poe/atlas/');

describe('Atlas 3.30.0c export', () => {
  it.each(['league', 'standard'])('includes a reachable Celestial Presence in %s', variant => {
    const updated = JSON.parse(readFileSync(new URL(`../../../public/data/atlas/3.30.0c/${variant}.json`, import.meta.url), 'utf8'));
    const patchTree = prepareTree(updated, '3.30.0c', variant);
    expect(latest).toBe('3.30.0c');
    expect(tree.nodes.has(27261)).toBe(false);
    const node = patchTree.nodes.get(27261);
    expect(node.name).toBe('Celestial Presence');
    expect(node.effects.map(effect => effect.stats)).toEqual([['Map Bosses'], ['Players'], ['Influenced Monsters']]);
    expect(updated.sprites.notableInactive.coords[node.icon]).toBeDefined();
    const oldPlan = { ...emptyPlan(tree.budget), allocated: new Set(routesFrom(tree, new Set(), new Set()).path(target).path) };
    expect(validatePlan(patchTree, oldPlan)).toBe(oldPlan);
    const plan = { ...emptyPlan(patchTree.budget), allocated: new Set(routesFrom(patchTree, new Set(), new Set()).path(node.id).path),
      effects: new Map([[node.id, node.effects[1].effect]]) };
    expect(validatePlan(patchTree, plan)).toBe(plan);
    expect(summarize(patchTree, plan).flatMap(section => section.rows).map(formatStat))
      .toContain('Eldritch Altars in your Maps always have one choice affecting Players');
  });
});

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
      expect.objectContaining({ before: 'Your Maps have ', after: ' chance to contain Ore Deposits', value: 16, showPlus: true }),
    ]);
  });

  it('combines additive effects with the same wording and keeps different effects separate', () => {
    const base = 'Your Maps have +8% chance to contain Ore Deposits';
    const conditional = '5% increased Maps found in your Maps for each Explicit Modifier';
    const special = 'Your Maps have +50% Surpassing Chance to contain a Strongbox';
    const otherCondition = '5% increased Maps found in your Maps for each Implicit Modifier';
    const notes = [conditional, conditional.replace('your Maps for', 'your maps\nfor'), otherCondition,
      special, special, '2% more Maps found in your Maps', '2% reduced Maps found in your Maps'];
    const nodes = new Map(notes.map((text, i) => [i + 1, { kind: 'small', mechanic: 'General maps', name: 'Test passive', stats: [text], effects: [] }]));
    nodes.set(10, { kind: 'small', mechanic: 'Settlers of Kalguur', name: 'Ore Chance', stats: [base], effects: [] });
    const mergedWorlds = [...tree.nodes.values()].find(node => node.name === 'Merged Worlds');
    const oreEffect = mergedWorlds.effects.find(effect => effect.stats.some(text => text.includes('Ore Deposits')));
    nodes.set(mergedWorlds.id, mergedWorlds);
    const plan = { ...emptyPlan(tree.budget), allocated: new Set([mergedWorlds.id, ...nodes.keys()]), effects: new Map([[mergedWorlds.id, oreEffect.effect]]) };
    const result = summarize({ ...tree, nodes }, plan);
    expect(result.find(section => section.title === 'Settlers of Kalguur').rows.map(row => row.amount?.value)).toEqual([28]);
    expect(result.find(section => section.title === 'Conditional and special').rows.map(formatStat)).toEqual([
      '10% increased Maps found in your Maps for each Explicit Modifier', otherCondition,
    ]);
    expect(result.find(section => section.title === 'General maps').rows.map(row => row.amount?.after ?? row.text))
      .toEqual([' Surpassing Chance to contain a Strongbox', '2% more Maps found in your Maps', ' reduced Maps found in your Maps']);
    expect(result.flatMap(section => section.rows).find(row => row.text === special).amount.value).toBe(100);
  });

  it('totals Bestiary and Rogue Exile modifiers with the same wording across values and an assigned choice', () => {
    const nodes = [...tree.nodes.values()];
    const withModifier = (text, count) => nodes.filter(node => node.stats.includes(text)).slice(0, count).map(node => node.id);
    const mergedWorlds = nodes.find(node => node.name === 'Merged Worlds');
    const exileEffect = mergedWorlds.effects.find(effect => effect.stats.some(text => text.endsWith('contain a Rogue Exile')));
    const allocated = new Set([
      ...withModifier('Red Beasts in your Maps have 4% chance to appear in Pairs', 3),
      ...withModifier('Your Maps have +25% Surpassing Chance to contain a Rogue Exile', 3),
      ...withModifier('Your Maps have +60% Surpassing Chance to contain a Rogue Exile', 1),
      ...withModifier('Your Maps that contain capturable Beasts contain 1 additional Yellow Beast', 3),
      ...withModifier('On defeating Mercenaries found in your Maps they drop 1 of their untaken Items', 2),
      mergedWorlds.id,
    ]);
    const plan = { ...emptyPlan(tree.budget), allocated, effects: new Map([[mergedWorlds.id, exileEffect.effect]]) };
    const result = summarize(tree, plan);
    expect(result.find(section => section.title === 'Bestiary').rows.map(formatStat)).toEqual([
      'Red Beasts in your Maps have 12% chance to appear in Pairs',
      'Your Maps that contain capturable Beasts contain 3 additional Yellow Beasts',
    ]);
    expect(result.find(section => section.title === 'Rogue Exiles').rows.map(formatStat)).toEqual([
      'Your Maps have +185% Surpassing Chance to contain a Rogue Exile',
    ]);
    expect(result.find(section => section.title === 'Mercenaries').rows.map(formatStat)).toEqual([
      'On defeating Mercenaries found in your Maps they drop 2 of their untaken Items',
    ]);
  });
});

describe('Atlas routing with the official tree', () => {
  it.each(['league', 'standard'])('draws explicit straight connection overrides in %s', variant => {
    const updated = JSON.parse(readFileSync(new URL(`../../../public/data/atlas/3.30.0c/${variant}.json`, import.meta.url), 'utf8'));
    const patchTree = prepareTree(updated, '3.30.0c', variant);
    const findEdge = (a, b) => patchTree.edges.find(edge => [edge.a.id, edge.b.id].includes(a) && [edge.a.id, edge.b.id].includes(b));
    for (const [a, b] of [[43387, 10399], [30254, 40503], [53022, 40503]]) {
      const edge = findEdge(a, b);
      const points = [];
      traceEdge({ moveTo: (...point) => points.push(point), lineTo: (...point) => points.push(point) }, edge);
      expect(points).toEqual([[edge.a.x, edge.a.y], [edge.b.x, edge.b.y]]);
    }
    expect(findEdge(41591, 40852).arc).toEqual({ x: -1579.08, y: -8581.24 });
    expect(routesFrom(patchTree, new Set(), new Set()).path(38684).path.slice(-3)).toEqual([43387, 10399, 38684]);
  });

  it('positions the full export and keeps all playable passives reachable', () => {
    expect(tree.nodes.size).toBe(1116);
    expect(tree.start).toBe(29045);
    expect(tree.budget).toBe(150);
    expect(routesFrom(tree, new Set(), new Set()).distance.size).toBe(967);
    expect(tree.edges.filter(edge => edge.gateway)).toHaveLength(2);
  });

  it('refunds passives disconnected from the start', () => {
    const route = routesFrom(tree, new Set(), new Set()).path(target).path;
    const plan = { ...emptyPlan(tree.budget), allocated: new Set(route) };
    expect(route.length).toBeGreaterThan(1);
    const refunded = deallocate(tree, plan, route[0]);
    expect(refunded.allocated.size).toBeLessThan(plan.allocated.size);
    expect(connected(tree, refunded.allocated)).toEqual(refunded.allocated);
  });

  it('connects required passives without using exclusions and detects blocked routes', () => {
    const plan = { ...emptyPlan(tree.budget), allocated: new Set([first]), desired: new Set([first, target]) };
    const route = routesFrom(tree, plan.allocated, plan.excluded).path(target).path;
    plan.excluded.add(route[0]);
    const result = optimize(tree, plan, 'balanced');
    expect(result.allocated.has(first) && result.allocated.has(target)).toBe(true);
    expect(result.allocated.has(route[0])).toBe(false);
    expect(validatePlan(tree, result)).toBe(result);
    expect(optimize(tree, { ...plan, excluded: new Set(tree.neighbors.get(tree.start)) }, 'balanced')).toBeNull();
  });

  it('reroutes around blocked nodes and clears optional paths when a target cycles back to neutral', () => {
    const start = optimize(tree, cycleOptimizerNode(emptyPlan(tree.budget), target), 'balanced');
    const detour = [...start.allocated].find(id => id !== target
      && routesFrom(tree, new Set(), new Set([id])).distance.has(target));
    expect(detour).toBeDefined();
    const rerouted = optimize(tree, cycleOptimizerNode(start, detour, true), 'balanced');
    expect(rerouted.allocated.has(target)).toBe(true);
    expect(rerouted.allocated.has(detour)).toBe(false);
    const blocked = optimize(tree, cycleOptimizerNode(rerouted, target), 'balanced');
    expect(blocked.desired.size).toBe(0);
    expect(blocked.excluded).toEqual(new Set([detour, target]));
    expect(blocked.allocated.size).toBe(0);
    const neutral = optimize(tree, cycleOptimizerNode(blocked, target), 'balanced');
    expect(neutral.excluded).toEqual(new Set([detour]));
    expect(neutral.allocated.size).toBe(0);
    expect(validatePlan(tree, neutral)).toBe(neutral);
    expect(start.desired).toEqual(new Set([target]));
  });
});

describe('Atlas share codes', () => {
  it('re-encodes a published 150-point link in 96 URL characters', () => {
    const oldCode = 'm2.AJb__yAkAAgE6BGUAgBgAAQ2RAAACDAIAQxFAADEsAGAQMEgCBAACAAoAAAAARBAIAEQACAIAAAIwQJBCEYAoWxAgICKIRAACIAgEmAAOJAAEggkAQBAAAMEARQFIACACAggAQAAQUAAgEDgAkhoEAKAQRACAEQCAAGGAEIAAAAAAAA';
    const updated = JSON.parse(readFileSync(new URL('../../../public/data/atlas/3.30.0c/league.json', import.meta.url), 'utf8'));
    const current = prepareTree(updated, '3.30.0c', 'league');
    const plan = validatePlan(current, decode(oldCode, current));
    const url = shareUrl(baseUrl, { version: current.version, variant: current.variant, plan }, current);
    expect(url).toContain('?v=3.30.0c#m3.');
    expect(url.length).toBe(96);
    const { code } = readLocation(new URL(url));
    expect(decode(code, current)).toEqual(plan);
    expect(() => decode(code.slice(0, -1), current)).toThrow();
    expect(() => decode(code + 'A', current)).toThrow();
  });

  it('shortens dense share links and preserves sparse settings and effects', () => {
    const effectNode = tree.nodes.get(712);
    const routes = routesFrom(tree, new Set(), new Set());
    const ids = new Set([...routes.path(effectNode.id).path, ...routes.distance.keys()]);
    ids.delete(tree.start);
    const allocated = new Set([...ids].slice(0, 146));
    const plan = {
      ...emptyPlan(148), allocated, desired: new Set([target]),
      excluded: new Set([[...ids].at(-1)]),
      effects: new Map([[effectNode.id, effectNode.effects[0].effect]]),
    };
    const snapshot = { version: tree.version, variant: tree.variant, plan };
    const url = shareUrl(baseUrl, snapshot, tree);
    const location = readLocation(new URL(url));
    expect(location.code).toMatch(/^m3\./);
    expect(location.code.length).toBeLessThan(encode(plan).length / 2);
    expect(validatePlan(tree, decode(location.code, tree))).toEqual(plan);
    expect(() => decode(location.code.slice(0, -5), tree)).toThrow();
    expect(parseImport(url, snapshot, tree.budget).compact).toEqual(location);
    expect(parseImport(location.code, snapshot, tree.budget).compact).toEqual(location);
    const sparse = { ...emptyPlan(tree.budget), allocated: new Set([first]) };
    expect(decode(encode(sparse, tree), tree)).toEqual(sparse);
  });

  it('restores allocated IDs, constraints, budget, variant and effects exactly', () => {
    const effectNode = tree.nodes.get(712);
    const plan = {
      ...emptyPlan(104),
      allocated: new Set(routesFrom(tree, new Set(), new Set()).path(effectNode.id).path),
      desired: new Set([target]), effects: new Map([[effectNode.id, effectNode.effects[0].effect]]),
    };
    plan.excluded.add(tree.neighbors.get(tree.start).find(id => !plan.allocated.has(id)));
    const url = new URL(shareUrl(baseUrl, { version: tree.version, variant: 'standard', plan }));
    const { version, variant, code } = readLocation(url);
    expect([version, variant]).toEqual(['3.30.0', 'standard']);
    expect(validatePlan(tree, decode(code))).toEqual(plan);
    expect(encode(decode(code))).toBe(code);
    expect(() => decode(code.slice(0, -5))).toThrow();
  });

  it('keeps allocations and effects from a legacy save with locks', () => {
    const node = tree.nodes.get(712);
    const route = routesFrom(tree, new Set(), new Set()).path(node.id).path;
    const words = [150, route.length, ...route, 0, 0, 1, node.id, 1, node.id, node.effects[0].effect];
    const bytes = Buffer.alloc(words.length * 2);
    words.forEach((value, index) => bytes.writeUInt16BE(value, index * 2));
    const plan = validatePlan(tree, decode(`m1.${bytes.toString('base64url')}`));
    expect(plan.allocated).toEqual(new Set(route));
    expect(plan.effects).toEqual(new Map([[node.id, node.effects[0].effect]]));
    expect(deallocate(tree, plan, node.id).allocated.has(node.id)).toBe(false);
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
