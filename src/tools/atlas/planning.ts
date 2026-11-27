import { selectable, type Tree } from './data';

export type Plan = {
  allocated: Set<number>;
  desired: Set<number>;
  excluded: Set<number>;
  effects: Map<number, number>;
  budget: number;
};
export const emptyPlan = (budget: number): Plan => ({
  allocated: new Set(), desired: new Set(), excluded: new Set(), effects: new Map(), budget,
});

export function connected(tree: Tree, allocated: Set<number>) {
  const kept = new Set<number>();
  const queue = [tree.start];
  for (let i = 0; i < queue.length; i++) {
    for (const id of tree.neighbors.get(queue[i]) ?? []) {
      if (!allocated.has(id) || kept.has(id)) continue;
      kept.add(id);
      queue.push(id);
    }
  }
  return kept;
}

// Adapted from Path of Pathing's ShortestPathToDesiredAlgorithm.
// Every node outside the connected allocation costs one point, so a
// multi-source breadth-first search replaces the weighted priority queue.
export function routesFrom(tree: Tree, allocated: Set<number>, excluded: Set<number>, reverse = false) {
  const queue = [tree.start, ...allocated];
  const previous = new Map<number, number | null>(queue.map(id => [id, null]));
  const distance = new Map<number, number>(queue.map(id => [id, 0]));
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    const neighbors = tree.neighbors.get(id) ?? [];
    for (const next of reverse ? [...neighbors].reverse() : neighbors) {
      if (excluded.has(next) || previous.has(next)) continue;
      previous.set(next, id);
      distance.set(next, distance.get(id)! + 1);
      queue.push(next);
    }
  }
  return {
    distance,
    path(id: number) {
      const path: number[] = [];
      let current = id;
      while (previous.get(current) != null) {
        path.push(current);
        current = previous.get(current)!;
      }
      return { path: path.reverse(), anchor: current };
    },
  };
}

export function withAllocation(plan: Plan, allocated: Set<number>): Plan {
  return { ...plan, allocated, effects: new Map([...plan.effects].filter(([id]) => allocated.has(id))) };
}

export function deallocate(tree: Tree, plan: Plan, id: number) {
  const candidate = new Set(plan.allocated);
  candidate.delete(id);
  return withAllocation(plan, connected(tree, candidate));
}

export function cycleOptimizerNode(plan: Plan, id: number, blockOnly = false): Plan {
  const desired = new Set(plan.desired);
  const excluded = new Set(plan.excluded);
  const wasDesired = desired.delete(id);
  if (!excluded.delete(id)) {
    if (blockOnly || wasDesired) excluded.add(id);
    else desired.add(id);
  }
  return { ...plan, desired, excluded };
}

export function validatePlan(tree: Tree, plan: Plan): Plan {
  const collections = [plan.allocated, plan.desired, plan.excluded];
  if (collections.some(ids => [...ids].some(id => !selectable(tree, id)))) throw new Error('The tree contains unknown passive IDs.');
  if ([...plan.excluded].some(id => plan.allocated.has(id) || plan.desired.has(id))) throw new Error('The tree contains conflicting node states.');
  if (connected(tree, plan.allocated).size !== plan.allocated.size) throw new Error('The tree has passives disconnected from the Atlas start.');
  if ([...plan.effects].some(([id, effect]) => !plan.allocated.has(id) || !tree.nodes.get(id)?.effects.some(item => item.effect === effect))) {
    throw new Error('The tree has an invalid passive effect.');
  }
  return plan;
}

// Adapted from Path of Pathing's AllocateNodeGroupsAlgorithm: repeatedly join
// required nodes by shortest paths. Try several orders and prune spare routes.
export function optimize(tree: Tree, plan: Plan, effort: 'fast' | 'balanced') {
  const required = [...plan.desired].sort((a, b) => a - b);
  let best: Set<number> | undefined;
  const attempts = effort === 'fast' ? 1 : 4;
  for (let attempt = 0; attempt < attempts; attempt++) {
    let current = new Set<number>();
    const pending = new Set(required);
    while (pending.size) {
      const routes = routesFrom(tree, current, plan.excluded, attempt % 2 === 1);
      const reachable = [...pending].filter(id => routes.distance.has(id));
      if (!reachable.length) return null;
      const direction = attempt === 3 ? -1 : 1;
      reachable.sort((a, b) => direction * (routes.distance.get(a)! - routes.distance.get(b)!) || (attempt >= 2 ? b - a : a - b));
      const next = reachable[0];
      for (const id of routes.path(next).path) current.add(id);
      for (const id of pending) if (current.has(id)) pending.delete(id);
    }
    const removable = [...current].filter(id => !required.includes(id));
    for (const id of removable) {
      if (!current.has(id)) continue;
      const candidate = new Set(current);
      candidate.delete(id);
      const kept = connected(tree, candidate);
      if (required.every(node => kept.has(node))) current = kept;
    }
    if (!best || current.size < best.size) best = current;
  }
  return withAllocation(plan, best ?? new Set());
}
