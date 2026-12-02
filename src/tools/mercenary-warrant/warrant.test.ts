import { describe, expect, it } from 'vitest';
import { joinWrappedSkillRows } from './recognize-supports';
import { compatibleSupports, readWarrant, screenshotWarrantText, suggestedWarrantFilters, warrantTradeUrl } from './warrant';

describe('mercenary warrant search', () => {
  it('preserves the skill attachment and trade IDs when opening a search', () => {
    const warrant = readWarrant([
      'Item Class: Map Fragments',
      'Mercenary Warrant',
      '--------',
      'Build: Infamous Manyshot',
      'Mercenary Level: 83',
      '--------',
      'Ice Shot',
      'Greater Multiple Projectiles (Tier: 3)',
      '--------',
      'Vaal Ice Shot',
      'Return (Tier: 3)',
      '--------',
      'Note: ~b/o 5 divine',
    ].join('\r\n'));
    expect(warrant.build?.label).toBe('Infamous Manyshot');
    expect(warrant.unresolved).toEqual([]);
    expect(warrant.groups.map(group => group.supports.map(support => support.text))).toEqual([
      ['Greater Multiple Projectiles (Tier 3)'], ['Return (Tier 3)'],
    ]);
    const url = new URL(warrantTradeUrl('Hardcore Covens', warrant.build!.id, [{ skill: warrant.groups[1], supportIds: ['mercenary.support_5293'] }]));
    expect(url.pathname).toBe('/trade/search/Hardcore%20Covens');
    expect(JSON.parse(url.searchParams.get('q')!).query.stats).toEqual([{
      type: 'mercenary',
      filters: [{ id: 'mercenary.skill_16381' }, { id: 'mercenary.support_5293' }],
    }]);
  });

  it('does not attach a recognized support to an unrelated skill', () => {
    const result = readWarrant('Infamous Manyshot\nIce Shot\nUnrecognized skill\nReturn (Tier III)');
    expect(result.build?.label).toBe('Infamous Manyshot');
    expect(result.groups[0].supports).toEqual([]);
    expect(result.unresolved).toEqual(['Unrecognized skill', 'Return (Tier III)']);
  });
});

it('imports the Smoulderstrike warrant with its identity and all linked supports', () => {
  const warrant = readWarrant(`
Item Class: Map Fragments
Rarity: Normal
Mercenary Warrant
--------
Vornik Valtor
--------
Build: Smoulderstrike
Mercenary Level: 83
--------
Punishment
Greater Faster Casting (Tier: 3)
Increased Area of Effect (Tier: 2)
--------
Inflame
Cooldown Recovery (Tier: 2)
Second Wind (Tier: 3)
--------
Flamebolt Strike
Added Fire (Tier: 2)
Fire Penetration (Tier: 2)
Pierce (Tier: 2)
Elemental Damage with Attacks (Tier: 2)
Return (Tier: 3)
--------
Vaal Molten Strike
Greater Area of Effect (Tier: 3)
Fire Penetration (Tier: 2)
Elemental Damage with Attacks (Tier: 2)
Greater Multiple Projectiles (Tier: 3)
Chain (Tier: 2)
--------
Infernal Cry
Cooldown Recovery (Tier: 2)
Second Wind (Tier: 3)
--------
Flame Aegis
--------
Right click this item to view Mercenary details.
Open a portal to the Proving Grounds by using this item in a personal Map Device.
`);
  expect(warrant.name).toBe('Vornik Valtor');
  expect(warrant.level).toBe('83');
  expect(warrant.build?.label).toBe('Smoulderstrike');
  expect(warrant.groups.map(group => [group.text, group.supports.length])).toEqual([
    ['Punishment', 2],
    ['Inflame', 2],
    ['Flamebolt Strike', 5],
    ['Vaal Molten Strike', 5],
    ['Infernal Cry', 2],
    ['Flame Aegis', 0],
  ]);
  expect(warrant.unresolved).toEqual([]);
  const [flamebolt, molten] = warrant.groups.slice(2, 4);
  const flameboltSupport = flamebolt.supports.find(support => support.text === 'Return (Tier 3)')!;
  const moltenSupport = molten.supports.find(support => support.text === 'Chain (Tier 2)')!;
  const url = new URL(warrantTradeUrl('Covens', warrant.build!.id, [
    { skill: flamebolt, supportIds: [flameboltSupport.id] },
    { skill: molten, supportIds: [moltenSupport.id] },
  ]));
  expect(JSON.parse(url.searchParams.get('q')!).query.stats).toEqual([
    { type: 'mercenary', filters: [{ id: flamebolt.id }, { id: flameboltSupport.id }] },
    { type: 'mercenary', filters: [{ id: molten.id }, { id: moltenSupport.id }] },
  ]);
});

it('turns the Flaming Charlatan panel OCR into a searchable warrant', () => {
  const text = screenshotWarrantText(
    '| Colton Parish —\nN| Flaming Charlatan Lvl 83',
    '11 Holy Flame Totem\nSe——\nPurifying Flame\nWave of Conviction of Trarthus\nHoly Mortar\nFlame Dash\nHerald of Ash',
  );
  const warrant = readWarrant(text);
  expect(warrant.name).toBe('Colton Parish');
  expect(warrant.build?.label).toBe('Flaming Charlatan');
  expect(warrant.level).toBe('83');
  expect(warrant.groups.map(skill => skill.text)).toEqual([
    'Holy Flame Totem', 'Purifying Flame', 'Wave of Conviction of Trarthus',
    'Holy Mortar', 'Flame Dash', 'Herald of Ash',
  ]);
  expect(warrant.groups[5].id).toBe('mercenary.skill_44334');
  expect(compatibleSupports('Holy Mortar').map(support => support.text)).toContain('Added Fire (Tier 2)');
  expect(warrant.unresolved).toEqual([]);
});

it('suggests the exact Vortex group from the Frosthand trade link', () => {
  const warrant = readWarrant(`
Mercenary Warrant
--------
Build: Frosthand
Mercenary Level: 83
--------
Ice Nova
Elemental Focus (Tier: 2)
Ailment Effect (Tier: 2)
Cold Penetration (Tier: 2)
Added Cold (Tier: 2)
Greater Faster Casting (Tier: 3)
--------
Vortex
Greater Swift Affliction (Tier: 3)
Faster Casting (Tier: 2)
Ailment Effect (Tier: 2)
Greater More Duration (Tier: 3)
`);
  const suggested = suggestedWarrantFilters(warrant.build?.label, warrant.groups);
  const url = new URL(warrantTradeUrl('Covens', warrant.build!.id,
    suggested.map(({ index, supportIds }) => ({ skill: warrant.groups[index], supportIds })), warrant.level));
  expect(JSON.parse(url.searchParams.get('q')!)).toEqual({
    query: {
      status: { option: 'securable' },
      type: { option: 'ElementalWitchCold', discriminator: 'mercenary_warrant' },
      stats: [{
        type: 'mercenary',
        filters: ['skill_31928', 'support_65240', 'support_26568', 'support_38851', 'support_61972']
          .map(id => ({ id: `mercenary.${id}` })),
      }],
      filters: { misc_filters: { filters: { ilvl: { min: 83 } } } },
    },
    sort: { price: 'asc' },
  });
  expect(suggestedWarrantFilters(warrant.build?.label, warrant.groups, {}, 5)[1])
    .toEqual({ index: 0, supportIds: [] });
});

it('prefers the build’s designated skill over a higher-tier secondary skill', () => {
  const warrant = readWarrant(`
Mercenary Warrant
Build: Flaming Charlatan
--------
Holy Flame Totem
Multiple Totems (Tier: 3)
--------
Wave of Conviction of Trarthus
`);
  expect(suggestedWarrantFilters(warrant.build?.label, warrant.groups)).toEqual([{ index: 1, supportIds: [] }]);
});

it('joins the wrapped Sanguimancer skill name across an OCR row separator', () => {
  const rows = joinWrappedSkillRows([
    { text: 'Corrupted Blade Vortex of the', bbox: { x0: 189, y0: 882, x1: 443, y1: 915 } },
    { text: 'S—', bbox: { x0: 399, y0: 882, x1: 455, y1: 883 } },
    { text: 'Scythe', bbox: { x0: 189, y0: 915, x1: 244, y1: 933 } },
    { text: 'Lightning Warp i', bbox: { x0: 190, y0: 961, x1: 326, y1: 999 } },
  ]);
  const text = screenshotWarrantText('be 2] Ryxelle, the Profuse\nSanguimancer Lvl 83', rows.map(row => row.text).join('\n'));
  const warrant = readWarrant(text);
  expect(warrant.name).toBe('Ryxelle, the Profuse');
  expect(warrant.groups.map(skill => skill.id)).toEqual(['mercenary.skill_8958', 'mercenary.skill_28757']);
});

it('uses clean nameplate OCR when the broader header adds stray text', () => {
  const header = 'Sa Ryxelle, the Profus\nSanguimancer Lvl 83';
  const warrant = readWarrant(screenshotWarrantText(header, 'Pride', 'Ryxelle, the Profuse'));
  expect(warrant.name).toBe('Ryxelle, the Profuse');
  expect(warrant.build?.label).toBe('Sanguimancer');
  expect(warrant.groups[0].text).toBe('Pride');
  expect(readWarrant(screenshotWarrantText(header, 'Pride', 'PE — =I /')).name).toBe('Sa Ryxelle, the Profus');
});
