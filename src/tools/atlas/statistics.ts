import type { Tree } from './data';
import type { Plan } from './planning';

type Amount = { before: string; after: string; value: number; showPlus: boolean; unit: '%' | ''; singularAfter?: string };
type Row = { source: string; text: string; amount?: Amount };
type Section = { title: string; rows: Row[] };

const additivePercent = /(?<![\w.+-])([+-]?\d+(?:\.\d+)?)%(?= (?:increased|reduced|(?:surpassing |additional )?chance|sooner|of Life missing)\b)/i;
const additiveCount = /(?<![\w.+-])(\+\d+)(?= Remnants\b)|(?<![\w.+-])(\d+)(?= additional Yellow Beasts?\b| of their untaken Items\b)/i;
const conditional = /\b(?:if|while|when|unless|for each|per|depending|instead|on completing)\b/i;
const specialSection = 'Conditional and special';

function parseAmount(text: string): Amount | undefined {
  const wording = text.trim().replace(/\s+/g, ' ');
  const unit = wording.includes('%') ? '%' : '';
  if (unit && wording.indexOf('%') !== wording.lastIndexOf('%')) return;
  const match = (unit ? additivePercent : additiveCount).exec(wording);
  if (!match) return;
  const number = match[1] ?? match[2];
  const suffix = wording.slice(match.index + match[0].length);
  const after = unit ? suffix : suffix.replace(/^ additional Yellow Beasts?\b/i, ' additional Yellow Beasts');
  return {
    before: wording.slice(0, match.index),
    after,
    value: Number(number),
    showPlus: number.startsWith('+'),
    unit,
    singularAfter: !unit && after.includes('additional Yellow Beasts')
      ? after.replace('additional Yellow Beasts', 'additional Yellow Beast') : undefined,
  };
}

export function formatStat(row: Row) {
  if (!row.amount) return row.text;
  const { before, after, value, showPlus, unit, singularAfter } = row.amount;
  const total = Number(value.toFixed(3));
  return `${before}${showPlus && total >= 0 ? '+' : ''}${total}${unit}${total === 1 ? singularAfter ?? after : after}`;
}

export function summarize(tree: Tree, plan: Plan): Section[] {
  const entries: { title: string; row: Row }[] = [];
  const totals = new Map<string, { title: string; row: Row & { amount: Amount } }>();
  for (const id of plan.allocated) {
    const node = tree.nodes.get(id)!;
    const isKeystone = node.kind === 'keystone';
    const selected = node.effects.find(effect => effect.effect === plan.effects.get(id));
    // The altar and remnant choices provide the subject that completes the base modifier.
    const choicePrefix = node.stats.length === 1 && node.stats[0].endsWith(' affecting') ? node.stats[0] : undefined;
    const modifiers = node.effects.length
      ? selected?.stats.map(text => choicePrefix ? `${choicePrefix} ${text}` : text) ?? ['No passive effect selected.']
      : node.stats;
    for (const text of modifiers) {
      const special = conditional.test(text) || node.kind === 'gateway' || node.effects.length > 0;
      const title = isKeystone ? 'Keystones' : special ? specialSection : node.mechanic;
      const source = isKeystone || special ? node.name : '';
      const amount = !isKeystone && node.kind !== 'gateway' ? parseAmount(text) : undefined;
      if (!amount) {
        entries.push({ title, row: { source, text } });
        continue;
      }

      // Keep the full wording and scope in the key. Only the additive amount varies.
      const key = JSON.stringify([amount.before.toLowerCase(), amount.unit, amount.after.toLowerCase()]);
      const total = totals.get(key);
      if (total) {
        total.row.amount.value += amount.value;
        total.row.amount.showPlus ||= amount.showPlus;
        // Prefer an ordinary passive's mechanic when an effect grants the same modifier.
        if (total.title === specialSection && !special) {
          total.title = title;
          total.row.source = source;
        }
      } else {
        const entry = { title, row: { source, text, amount } };
        totals.set(key, entry);
        entries.push(entry);
      }
    }
  }

  const sections = new Map<string, Row[]>();
  for (const { title, row } of entries) {
    const rows = sections.get(title) ?? [];
    rows.push(row);
    sections.set(title, rows);
  }
  const priority = (title: string) => title === 'General maps' ? 0 : title === 'Keystones' ? 2 : title === specialSection ? 3 : 1;
  return [...sections].sort(([a], [b]) => priority(a) - priority(b) || a.localeCompare(b))
    .map(([title, rows]) => ({ title, rows }));
}
