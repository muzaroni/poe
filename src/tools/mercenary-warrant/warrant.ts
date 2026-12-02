import catalog from './trade-data.json';
import compatibility from './support-compatibility.json';
import priorities from './trade-priorities.json';

interface Stat {
  id: string;
  text: string;
}

interface Skill extends Stat {
  supports: Stat[];
}

const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
const skills = catalog.stats.filter(({ id }) => id.startsWith('mercenary.skill_'));
const supports = catalog.stats.filter(({ id }) => id.startsWith('mercenary.support_'));
export const warrantTypes = catalog.types;
const compatibleIds: Record<string, string[]> = compatibility.skills;

export function compatibleSupports(skill: string) {
  const ids = compatibleIds[skill] ?? [];
  return supports.filter(support => ids.includes(support.id)).sort((a, b) => a.text.localeCompare(b.text));
}

export function screenshotSkillName(line: string, exact = false) {
  const words = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const text = words(line);
  return skills.filter(skill => exact ? text === words(skill.text) : ` ${text} `.includes(` ${words(skill.text)} `))
    .sort((a, b) => b.text.length - a.text.length)[0]?.text;
}

export function screenshotWarrantText(header: string, rows: string, nameplate = '') {
  const headerLines = header.split('\n').map(line => line.trim()).filter(Boolean);
  const build = [...warrantTypes].sort((a, b) => b.label.length - a.label.length).find(type =>
    headerLines.some(line => line.toLowerCase().includes(type.label.toLowerCase())),
  );
  const headerIndex = headerLines.findIndex(line => build && line.toLowerCase().includes(build.label.toLowerCase()));
  const plate = nameplate.trim().replace(/^[^\p{L}]+|[^\p{L}.]+$/gu, '');
  const name = /^[\p{L}'’.-]+(?:,?\s+[\p{L}'’.-]+)+$/u.test(plate) ? plate
    : headerIndex > 0 ? headerLines[headerIndex - 1].replace(/^.*?\]\s*(?=[A-Z])/, '')
    .replace(/^[^a-z]+/i, '').split('|')[0].replace(/[^a-z.]+$/i, '').trim() : '';
  const level = headerLines[headerIndex]?.match(/\b(?:lvl|level)\s*:?\s*(\d{1,2})\b/i)?.[1];
  const matches = new Set<string>();
  for (const line of rows.split('\n')) {
    const match = screenshotSkillName(line);
    if (match) matches.add(match);
  }
  if (!matches.size) return '';
  return [
    'Mercenary Warrant',
    ...(name && build ? ['--------', name, '--------'] : []),
    ...(build ? [`Build: ${build.label}`] : []),
    ...(level ? [`Mercenary Level: ${level}`] : []),
    ...[...matches].flatMap(skill => ['--------', skill]),
  ].join('\n');
}

export function readWarrant(text: string) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const buildLabel = lines.find(line => /^build\s*:/i.test(line))?.replace(/^build\s*:\s*/i, '');
  const name = text.match(/^Mercenary Warrant\s*\r?\n-+\s*\r?\n([^\r\n]+)\r?\n-+\s*\r?\nBuild\s*:/im)?.[1].trim();
  const level = text.match(/^Mercenary Level\s*:\s*(\d+)/im)?.[1];
  const build = warrantTypes.find(type => normalize(type.label) === normalize(buildLabel ?? '')) ??
    (!buildLabel ? warrantTypes.find(type => lines.some(line =>
      [normalize(type.label), normalize(`Mercenary Warrant ${type.label}`)].includes(normalize(line)),
    )) : undefined);
  const groups: Skill[] = [];
  const unresolved: string[] = [];
  let active: Skill | undefined;

  for (const line of lines) {
    if (/^Right.click this item to view Mercenary details\.|^Open a portal to the Proving Grounds\b/i.test(line)) break;
    if (/^[-–—]{3,}$/.test(line)) {
      active = undefined;
      continue;
    }
    if (/^(?:Item Class|Rarity|Build|Mercenary Level|Item Level|Area Level|Limit|Portal|Item Tier|Note)\s*:|^Mercenary Warrant\b|^(?:Corrupted|Unidentified)$/i.test(line)) {
      active = undefined;
      continue;
    }
    if (line === name || (build && normalize(line) === normalize(build.label))) continue;
    const skillName = line.replace(/\s*\((?:level|lvl)\s*:?\s*\d+\)\s*$/i, '');
    const matches = skills.filter(skill => normalize(skill.text) === normalize(skillName));
    if (matches.length > 1 && skillName === 'Herald of Ash' && build) {
      // The trade site uses a different Herald of Ash stat for Chaplain of the Well.
      const id = build.label === 'Chaplain of the Well' ? 'mercenary.skill_31201' : 'mercenary.skill_44334';
      matches.splice(0, matches.length, ...matches.filter(skill => skill.id === id));
    }
    if (matches.length === 1) {
      active = { ...matches[0], supports: [] };
      groups.push(active);
      continue;
    }
    const tiered = line.match(/^(.+?)\s*\(?\s*Tier\s*:?\s*(III|II|I|[123])\s*\)?$/i);
    if (tiered) {
      const [, name, tier] = tiered;
      const tierNumber = ['I', 'II', 'III'].indexOf(tier.toUpperCase()) + 1 || Number(tier);
      const supportLabel = name.trim().replace(/\s+Support$/i, '');
      const candidates = supports.filter(support =>
        normalize(support.text) === normalize(`${supportLabel} Tier ${tierNumber}`),
      );
      if (active && candidates.length === 1) {
        if (!active.supports.some(support => support.id === candidates[0].id)) active.supports.push(candidates[0]);
      } else {
        unresolved.push(line);
      }
      continue;
    }
    unresolved.push(line);
    active = undefined;
  }

  return { build, name, level, groups, unresolved: [...new Set(unresolved)] };
}

const moneySkillsByBuild: Record<string, string[]> = priorities.builds;
const supportTier = (support: Stat) => Number(support.text.match(/\(Tier ([123])\)$/)?.[1] ?? 0);

export function suggestedWarrantFilters(
  build: string | undefined,
  skills: Skill[],
  inferred: Record<string, string[]> = {},
  count = 1,
) {
  const moneySkills = moneySkillsByBuild[build?.replace(/^Infamous /i, '') ?? ''] ?? [];
  const ranked = skills.map((skill, index) => {
    const moneyIndex = moneySkills.indexOf(skill.text);
    const eligible = skill.supports.filter(support => !inferred[skill.text]?.includes(support.text));
    return {
      index,
      eligible,
      moneyRank: moneyIndex < 0 ? 0 : moneySkills.length - moneyIndex,
      tierThree: eligible.filter(support => supportTier(support) === 3).length,
      tierSum: eligible.reduce((sum, support) => sum + supportTier(support), 0),
    };
  }).sort((a, b) => b.moneyRank - a.moneyRank || b.tierThree - a.tierThree ||
    b.tierSum - a.tierSum || b.eligible.length - a.eligible.length || a.index - b.index);

  return ranked.slice(0, count).map(({ index, eligible }, rank) => ({
    index,
    supportIds: rank === 0 ? eligible.sort((a, b) => supportTier(b) - supportTier(a)).slice(0, 5).map(support => support.id) : [],
  }));
}

export function warrantTradeUrl(
  league: string,
  build: string,
  selection: { skill: Skill; supportIds: string[] }[],
  level?: string,
) {
  const query = {
    query: {
      status: { option: 'securable' },
      type: { option: build, discriminator: 'mercenary_warrant' },
      stats: selection.map(({ skill, supportIds }) => ({
        type: 'mercenary',
        filters: [skill, ...skill.supports.filter(support => supportIds.includes(support.id))
          .sort((a, b) => supportTier(b) - supportTier(a))].map(({ id }) => ({ id })),
      })),
      ...(level ? { filters: { misc_filters: { filters: { ilvl: { min: Number(level) } } } } } : {}),
    },
    sort: { price: 'asc' },
  };
  return `https://www.pathofexile.com/trade/search/${encodeURIComponent(league.trim())}?q=${encodeURIComponent(JSON.stringify(query))}`;
}
