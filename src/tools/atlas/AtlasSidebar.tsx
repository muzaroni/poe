import { useState } from 'react';
import { BookmarkPlus, ChevronRight, CircleHelp, Crosshair } from 'lucide-react';
import { variantLabels, type Tree } from './data';
import type { Plan } from './planning';
import { textSizeRange, type Preferences, type SavedTree } from './state';
import { formatStat, summarize } from './statistics';

const tabs = ['Statistics', 'Saved', 'Settings'] as const;
export type Tab = typeof tabs[number];
type Props = {
  tree: Tree; plan: Plan; prefs: Preferences; tab: Tab; setTab: (tab: Tab) => void;
  animateArtwork: boolean;
  setPrefs: (change: Partial<Preferences>) => void; setBudget: (budget: number) => void;
  saved: SavedTree[]; save: (name: string) => void;
  savedAction: (tree: SavedTree, action: 'load' | 'rename' | 'duplicate' | 'delete') => void;
};

function highlightStatNumbers(text: string) {
  return text.split(/([+−-]?\d+(?:[.,]\d+)*(?:[-–]\d+(?:[.,]\d+)*)?(?:%|\+)?)/g)
    .map((part, i) => i % 2 === 1 ? <strong className="atlas-stat-number" key={i}>{part}</strong> : part);
}

export default function AtlasSidebar(props: Props) {
  const { tree, plan, prefs, tab, setTab, saved, save, savedAction } = props;
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => new Set());
  const [name, setName] = useState('');
  const [budgetText, setBudgetText] = useState<string | undefined>();
  const sections = tab === 'Statistics' ? summarize(tree, plan) : [];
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
        {sections.map(section => <details className="atlas-stat-section" key={section.title}
          open={!collapsedSections.has(section.title)} onToggle={event => {
            const collapsed = !event.currentTarget.open;
            setCollapsedSections(previous => {
              if (previous.has(section.title) === collapsed) return previous;
              const next = new Set(previous);
              if (collapsed) next.add(section.title);
              else next.delete(section.title);
              return next;
            });
          }}>
          <summary><ChevronRight size={13} aria-hidden="true"/>{section.title}</summary>
          <ul>{section.rows.map((row, i) => <li key={i}>
            {row.source && row.source !== section.rows[i - 1]?.source && <strong className="atlas-stat-source">{row.source}</strong>}
            {highlightStatNumbers(formatStat(row))}
          </li>)}</ul>
        </details>)}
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
          <p>Drag or use arrow keys to pan. Scroll or use + and − to zoom. Press 0 to fit.</p>
          <p>Optimize reroutes as you click to select, block, or reset passives. Right-click to block or unblock directly.</p>
          <p>Atlas data and artwork by <a href="https://github.com/grindinggear/atlastree-export">Grinding Gear Games</a>. Positioning, routing and link conventions adapted from <a href="https://github.com/Lilylicious/PathOfPathing">Path of Pathing</a> under the <a href={`${tree.folder}../LICENSE-path-of-pathing.txt`}>MIT license</a>.</p>
        </details>
      </>}
    </div>
  </aside>;
}
