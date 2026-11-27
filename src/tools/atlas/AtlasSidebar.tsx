import { useState } from 'react';
import { BookmarkPlus, CircleHelp, Crosshair, LockKeyhole, Search } from 'lucide-react';
import { variantLabels, type AtlasNode, type Tree } from './data';
import type { Plan } from './planning';
import { textSizeRange, type Preferences, type SavedTree } from './state';
import { summarize } from './statistics';

export type Tab = 'Statistics' | 'Nodes' | 'Saved' | 'Settings';
export const tabs: Tab[] = ['Statistics', 'Nodes', 'Saved', 'Settings'];
type Props = {
  tree: Tree; plan: Plan; prefs: Preferences; tab: Tab; setTab: (tab: Tab) => void;
  animateArtwork: boolean;
  setPrefs: (change: Partial<Preferences>) => void; setBudget: (budget: number) => void;
  selected?: AtlasNode; focused: (node: AtlasNode) => void;
  onChoose: (node: AtlasNode, action: 'primary' | 'exclude' | 'lock' | 'inspect') => void;
  chooseEffect: (node: AtlasNode, effect: number) => void;
  saved: SavedTree[]; save: (name: string) => void;
  savedAction: (tree: SavedTree, action: 'load' | 'rename' | 'duplicate' | 'delete') => void;
  query: string; setQuery: (query: string) => void; matches: Set<number> | null;
  clusterHighlights: ReadonlySet<string>; toggleCluster: (mechanic: string) => void;
};

const nodeFilters = ['Allocated', 'Desired', 'Excluded', 'Locked', 'All passives'] as const;
type NodeFilter = typeof nodeFilters[number];

function highlightStatNumbers(text: string) {
  return text.split(/([+−-]?\d+(?:[.,]\d+)*(?:[-–]\d+(?:[.,]\d+)*)?(?:%|\+)?)/g)
    .map((part, i) => i % 2 === 1 ? <strong className="atlas-stat-number" key={i}>{part}</strong> : part);
}

export default function AtlasSidebar(props: Props) {
  const { tree, plan, prefs, tab, setTab, selected, onChoose, chooseEffect, focused, saved, save, savedAction, query, setQuery, matches } = props;
  const [filter, setFilter] = useState<NodeFilter>('All passives');
  const [limit, setLimit] = useState(55);
  const [name, setName] = useState('');
  const [budgetText, setBudgetText] = useState<string | undefined>();
  const sections = tab === 'Statistics' ? summarize(tree, plan) : [];
  const counts = { Allocated: plan.allocated, Desired: plan.desired, Excluded: plan.excluded, Locked: plan.locked };
  const nodes = tab === 'Nodes' ? [...tree.nodes.values()].filter(node =>
    node.kind !== 'start' && node.kind !== 'banner' && (!matches || matches.has(node.id))
    && (filter === 'All passives' || counts[filter].has(node.id)))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id) : [];
  return <aside className="atlas-sidebar" id="atlas-sidebar" aria-label="Atlas planning sidebar">
    <div className="atlas-tabs" role="tablist" aria-label="Planner panels">
      {tabs.map((item, i) => <button key={item} id={`atlas-tab-${i}`} role="tab" aria-selected={tab === item} aria-controls="atlas-panel" tabIndex={tab === item ? 0 : -1}
        onClick={() => setTab(item)} onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
            : (i + (event.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length;
          setTab(tabs[next]);
          document.getElementById(`atlas-tab-${next}`)?.focus();
        }}>{item}</button>)}
    </div>
    <div className="atlas-panel" id="atlas-panel" role="tabpanel" aria-labelledby={`atlas-tab-${tabs.indexOf(tab)}`} key={tab}>
      {tab === 'Statistics' && <>
        <div className="atlas-panel-heading"><h2>Atlas modifiers</h2><span>{plan.allocated.size} allocated</span></div>
        {!sections.length && <div className="atlas-empty">
          <Crosshair size={23} aria-hidden="true" />
          <strong>No passives allocated</strong>
          <p>Choose a passive on the tree to see its modifiers here.</p>
        </div>}
        {sections.map(section => <section className="atlas-stat-section" key={section.title}>
          <h3>{section.title}</h3>
          <ul>{section.rows.map((row, i) => <li key={i}>
            {row.source && row.source !== section.rows[i - 1]?.source && <strong className="atlas-stat-source">{row.source}</strong>}
            {highlightStatNumbers(row.amount
              ? row.amount.before + (row.amount.showPlus && row.amount.value >= 0 ? '+' : '') + Number(row.amount.value.toFixed(3)) + '%' + row.amount.after
              : row.text)}
          </li>)}</ul>
        </section>)}
      </>}
      {tab === 'Nodes' && <>
        <div className="atlas-panel-heading"><h2>Passives</h2><span>{nodes.length} shown by filter</span></div>
        {selected && <section className="atlas-node-detail">
          <div className="atlas-node-title"><h3>{selected.name}</h3><button aria-label="Center selected node" title="Center selected node" onClick={() => focused(selected)}><Crosshair size={15}/></button></div>
          <p className="atlas-muted">{selected.mechanic} · {selected.kind === 'banner' ? 'Mechanic marker' : selected.kind}</p>
          {selected.stats.map((stat, index) => <p key={index}>{stat}</p>)}
          {selected.reminder.length > 0 && <details><summary>Details</summary>{selected.reminder.map((stat, index) => <p key={index}>{stat}</p>)}</details>}
          {selected.kind === 'banner' && <div className="atlas-node-actions">
            <button className="atlas-cluster-toggle" aria-pressed={props.clusterHighlights.has(selected.mechanic)} onClick={() => props.toggleCluster(selected.mechanic)}>Highlight matching clusters</button>
          </div>}
          {selected.kind !== 'banner' && selected.kind !== 'start' && <div className="atlas-node-actions">
            <button onClick={() => onChoose(selected, 'primary')}>{prefs.mode === 'manual' ? plan.allocated.has(selected.id) ? 'Refund' : 'Allocate' : plan.desired.has(selected.id) ? 'Clear desired' : 'Mark desired'}</button>
            <button onClick={() => onChoose(selected, 'lock')}><LockKeyhole size={13}/>{plan.locked.has(selected.id) ? 'Unlock' : 'Lock'}</button>
            {prefs.mode === 'optimize' && <button onClick={() => onChoose(selected, 'exclude')}>{plan.excluded.has(selected.id) ? 'Include' : 'Exclude'}</button>}
          </div>}
          {selected.effects.length > 0 && <fieldset className="atlas-effects" disabled={!plan.allocated.has(selected.id)}>
            <legend>Passive effect</legend>
            {selected.effects.map(effect => <label key={effect.effect}>
              <input type="radio" name="atlas-effect" checked={plan.effects.get(selected.id) === effect.effect} onChange={() => chooseEffect(selected, effect.effect)}/>
              <span>{effect.stats.join(' ')}</span>
            </label>)}
          </fieldset>}
        </section>}
        <div className="atlas-node-filter">
          <div className="atlas-search"><Search size={14} aria-hidden="true"/><input type="search" aria-label="Filter passives" placeholder="Filter passives" value={query} onChange={event => { setLimit(55); setQuery(event.target.value); }}/></div>
          <select aria-label="Node state" value={filter} onChange={event => { setFilter(event.target.value as NodeFilter); setLimit(55); }}>
            {nodeFilters.map(key => <option key={key} value={key}>{key}{key !== 'All passives' && ` (${counts[key].size})`}</option>)}
          </select>
        </div>
        <ul className="atlas-node-list">
          {nodes.slice(0, limit).map(node => <li key={node.id}><button onClick={() => focused(node)} aria-pressed={selected?.id === node.id}>
            <span>{node.name}</span>
            <span className="atlas-node-flags">{(['allocated', 'desired', 'excluded', 'locked'] as const).filter(key => plan[key].has(node.id)).map(key => <i className={`atlas-dot ${key}`} key={key} title={key} aria-label={key}/>)}</span>
            <Crosshair size={13} aria-hidden="true"/>
          </button></li>)}
        </ul>
        {!nodes.length && <p className="atlas-muted">No passives match this filter.</p>}
        {nodes.length > limit && <button className="atlas-more" onClick={() => setLimit(limit + 55)}>Show more passives</button>}
      </>}
      {tab === 'Saved' && <>
        <div className="atlas-panel-heading"><h2>Saved trees</h2><span>{saved.length} on this device</span></div>
        <form className="atlas-save-form" onSubmit={event => { event.preventDefault(); if (name.trim()) { save(name.trim()); setName(''); } }}>
          <input required maxLength={80} placeholder="Tree name" aria-label="Tree name" value={name} onChange={event => setName(event.target.value)}/>
          <button type="submit" title="Save current tree"><BookmarkPlus size={15}/>Save</button>
        </form>
        {!saved.length && <p className="atlas-muted">Save your current tree to keep an independent copy on this device.</p>}
        <ul className="atlas-saved-list">
          {saved.map(item => <li key={item.id}>
            <strong>{item.name}</strong>
            <p>{item.version} · {variantLabels[item.variant]}{item.points !== undefined && ` · ${item.points} points`}</p>
            <div>{(['load', 'rename', 'duplicate', 'delete'] as const).map(action => <button key={action} onClick={() => savedAction(item, action)}>{action[0].toUpperCase() + action.slice(1)}</button>)}</div>
          </li>)}
        </ul>
      </>}
      {tab === 'Settings' && <>
        <div className="atlas-panel-heading"><h2>Planner settings</h2></div>
        <div className="atlas-setting atlas-text-size">
          <div><label htmlFor="atlas-text-size">Text size</label><output htmlFor="atlas-text-size">{prefs.textSize}%</output></div>
          <input id="atlas-text-size" type="range" {...textSizeRange} value={prefs.textSize} aria-valuetext={`${prefs.textSize}%`}
            onChange={event => props.setPrefs({ textSize: event.target.valueAsNumber })}/>
        </div>
        <form className="atlas-setting" onSubmit={event => {
          event.preventDefault();
          const value = Number(budgetText ?? plan.budget);
          if (Number.isInteger(value) && value >= 1 && value <= 1000) { props.setBudget(value); setBudgetText(undefined); }
        }}>
          <label htmlFor="atlas-budget">Point budget</label>
          <div><input id="atlas-budget" type="number" min="1" max="1000" required value={budgetText ?? plan.budget} onChange={event => setBudgetText(event.target.value)}/>
            <button type="submit">Apply</button><button type="button" onClick={() => { setBudgetText(undefined); props.setBudget(tree.budget); }}>Default</button></div>
        </form>
        <label className="atlas-setting">Optimizer effort
          <select value={prefs.effort} onChange={event => props.setPrefs({ effort: event.target.value as Preferences['effort'] })}>
            <option value="balanced">Balanced · four route orders</option><option value="fast">Fast · one route order</option>
          </select>
        </label>
        <label className="atlas-check"><input type="checkbox" checked={prefs.artwork} onChange={event => props.setPrefs({ artwork: event.target.checked })}/>Show Atlas background and wheel art</label>
        <label className="atlas-check"><input type="checkbox" disabled={!prefs.artwork} checked={props.animateArtwork} onChange={event => props.setPrefs({ animateArtwork: event.target.checked })}/>Animate Atlas rings</label>
        <label className="atlas-check"><input type="checkbox" checked={prefs.preview} onChange={event => props.setPrefs({ preview: event.target.checked })}/>Preview allocations and refunds</label>
        <details className="atlas-settings-help"><summary><CircleHelp size={15}/> Controls and data</summary>
          <p>Drag or use arrow keys to pan. Scroll or use + and − to zoom. Press 0 to fit. Shift-click a passive to lock or unlock it.</p>
          <p>Optimize connects desired and locked passives around exclusions. The result is approximate. Set a budget to track remaining points.</p>
          <p>Atlas data and artwork by <a href="https://github.com/grindinggear/atlastree-export">Grinding Gear Games</a>. Positioning, routing and link conventions adapted from <a href="https://github.com/Lilylicious/PathOfPathing">Path of Pathing</a> under the <a href={`${tree.folder}../LICENSE-path-of-pathing.txt`}>MIT license</a>.</p>
        </details>
      </>}
    </div>
  </aside>;
}
