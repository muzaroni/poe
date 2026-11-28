import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Clipboard, Download, ImageUp, PanelRightClose, PanelRightOpen, Redo2, RotateCcw, Share2, Undo2, X } from 'lucide-react';
import AtlasViewport, { type EffectPickerAnchor } from './AtlasViewport';
import AtlasSidebar, { type Tab } from './AtlasSidebar';
import AtlasScreenshotImport from './AtlasScreenshotImport';
import { isVariant, latest, loadTree, selectable, variantLabels, versions, type AtlasNode, type Tree, type Variant } from './data';
import { cycleOptimizerNode, deallocate, emptyPlan, optimize, routesFrom, validatePlan, type Plan } from './planning';
import {
  decode, defaultPreferences, encode, officialUrl, parseImport, readLocal, readLocation, shareUrl, textSizeRange, writeLocal,
  type Preferences, type SavedTree,
} from './state';
import './atlas.css';

type History = { past: Plan[]; current: Plan; future: Plan[] };
type Workspace = { tree: Tree; history: History };
type Modal = 'share' | 'import' | 'screenshot' | 'reset' | { action: 'rename' | 'delete'; item: SavedTree };
const historyOf = (current: Plan): History => ({ past: [], current, future: [] });
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Could not open this Atlas tree.';

function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="atlas-dialog" aria-labelledby="atlas-dialog-title" onCancel={event => { event.preventDefault(); close(); }}>
    <div className="atlas-dialog-header"><h2 id="atlas-dialog-title">{title}</h2><button aria-label="Close dialog" onClick={close}><X size={17}/></button></div>
    <div className="atlas-dialog-body">{children}</div>
  </dialog>;
}

export default function AtlasPlanner({ base }: { base: string }) {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [prefs, setPreferences] = useState(defaultPreferences);
  const [saved, setSaved] = useState<SavedTree[]>([]);
  const [tab, setTab] = useState<Tab>('Statistics');
  const [query, setQuery] = useState('');
  const [mechanic, setMechanic] = useState('');
  const [clusterHighlights, setClusterHighlights] = useState<Set<string>>(() => new Set());
  const [masteryColors, setMasteryColors] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [effectPicker, setEffectPicker] = useState<EffectPickerAnchor>();
  const [modal, setModal] = useState<Modal>();
  const [draft, setDraft] = useState('');
  const [dialogError, setDialogError] = useState('');
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState('');
  const request = useRef<AbortController | null>(null);
  const shareField = useRef<HTMLInputElement>(null);
  const tree = workspace?.tree;
  const animateArtwork = prefs.animateArtwork;
  const plan = workspace?.history.current;
  const routes = useMemo(() => tree && plan ? routesFrom(tree, plan.allocated, plan.excluded) : undefined, [tree, plan]);
  const matches = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!tree || (!terms.length && !mechanic)) return null;
    return new Set([...tree.nodes.values()].filter(node =>
      (!mechanic || node.mechanic === mechanic) && terms.every(term => node.keywords.includes(term))).map(node => node.id));
  }, [tree, query, mechanic]);

  function setPrefs(change: Partial<Preferences>) {
    const next = { ...prefs, ...change };
    setPreferences(next);
    writeLocal('preferences', next);
  }

  const record = useCallback((currentTree: Tree, next: Plan) => {
    const snapshot = { version: currentTree.version, variant: currentTree.variant, plan: next };
    const url = new URL(window.location.href);
    const nextUrl = shareUrl(url, snapshot, currentTree);
    if (url.href !== nextUrl) window.history.replaceState(window.history.state, '', nextUrl);
    writeLocal('session', { version: snapshot.version, variant: snapshot.variant, code: encode(next) });
  }, []);

  function startRequest() {
    setEffectPicker(undefined);
    request.current?.abort();
    const next = new AbortController();
    request.current = next;
    setBusy(true);
    setFailure('');
    return next;
  }

  function install(nextTree: Tree, nextPlan: Plan) {
    setWorkspace({ tree: nextTree, history: historyOf(nextPlan) });
    setMechanic('');
    setClusterHighlights(new Set());
    record(nextTree, nextPlan);
  }

  async function initialize() {
    const pending = startRequest();
    try {
      const url = new URL(window.location.href);
      let location;
      let notice = '';
      try { location = readLocation(url); }
      catch (error) { notice = errorText(error); }
      const local = !url.hash && !url.searchParams.has('v') && !url.searchParams.has('variant')
        ? readLocal<{ version: string; variant: Variant; code: string } | null>('session', null) : null;
      const choice = local && versions.includes(local.version) && isVariant(local.variant) ? local : location;
      const loaded = await loadTree(base, choice?.version ?? latest, choice?.variant ?? 'league', pending.signal);
      let nextPlan = emptyPlan(loaded.budget);
      if (choice?.code) {
        try { nextPlan = validatePlan(loaded, decode(choice.code, loaded)); }
        catch (error) { notice = errorText(error); }
      }
      if (pending.signal.aborted) return;
      install(loaded, nextPlan);
      setMessage(notice);
    } catch (error) {
      if (!pending.signal.aborted) setFailure(errorText(error));
    } finally {
      if (!pending.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const stored = readLocal<Partial<Omit<Preferences, 'animateArtwork'>> & { animateArtwork?: boolean | null }>('preferences', {});
    const textSize = typeof stored.textSize === 'number' && Number.isFinite(stored.textSize)
      ? Math.max(textSizeRange.min, Math.min(textSizeRange.max, stored.textSize)) : defaultPreferences.textSize;
    setPreferences({ ...defaultPreferences, collapsed: matchMedia('(max-width: 760px)').matches,
      ...stored, animateArtwork: stored.animateArtwork ?? defaultPreferences.animateArtwork, textSize });
    const items = readLocal<unknown>('saved', []);
    if (Array.isArray(items)) setSaved(items.filter(item => item && typeof item.id === 'string' && typeof item.name === 'string'
      && typeof item.version === 'string' && isVariant(item.variant) && typeof item.code === 'string'));
    void initialize();
    const onHashChange = () => { void initialize(); };
    window.addEventListener('hashchange', onHashChange);
    return () => { request.current?.abort(); window.removeEventListener('hashchange', onHashChange); };
  }, [base]);

  function commit(next: Plan) {
    if (!workspace || !plan || encode(next) === encode(plan)) return;
    const { history, tree: currentTree } = workspace;
    setWorkspace({ tree: currentTree, history: { current: next, past: [...history.past.slice(-99), history.current], future: [] } });
    record(currentTree, next);
  }

  const travel = useCallback((direction: 'undo' | 'redo') => {
    if (!workspace || busy) return;
    const { past, current, future } = workspace.history;
    const previous = direction === 'undo' ? past.at(-1) : future[0];
    if (!previous) return;
    setEffectPicker(undefined);
    const history = direction === 'undo'
      ? { past: past.slice(0, -1), current: previous, future: [current, ...future] }
      : { past: [...past, current], current: previous, future: future.slice(1) };
    setWorkspace({ ...workspace, history });
    record(workspace.tree, previous);
    setMessage('');
  }, [workspace, busy, record]);

  const canUndo = !busy && !modal && !!workspace?.history.past.length;
  useEffect(() => {
    if (!canUndo) return;

    function undoShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || !(event.ctrlKey || event.metaKey)
        || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'z') return;
      if (event.composedPath().some(target => target instanceof HTMLElement
        && (target.isContentEditable || target.matches('input, textarea, select, [role="textbox"]')))) return;

      event.preventDefault();
      travel('undo');
    }

    window.addEventListener('keydown', undoShortcut);
    return () => window.removeEventListener('keydown', undoShortcut);
  }, [canUndo, travel]);

  async function openSnapshot(version: string, variant: Variant, nextPlan?: Plan | string, targets = false, root?: number) {
    const pending = startRequest();
    try {
      const loaded = tree?.version === version && tree.variant === variant ? tree : await loadTree(base, version, variant, pending.signal);
      let next = typeof nextPlan === 'string' ? decode(nextPlan, loaded) : nextPlan ?? emptyPlan(loaded.budget);
      if (targets) {
        if (root !== loaded.start) throw new Error('This Path of Pathing link uses a different Atlas starting point.');
        validatePlan(loaded, next);
        const result = optimize(loaded, next, prefs.effort);
        if (!result) throw new Error('Some imported targets cannot be reached around their exclusions.');
        next = result;
      }
      validatePlan(loaded, next);
      if (pending.signal.aborted) return false;
      if (loaded === tree) commit(next);
      else install(loaded, next);
      setMessage(targets ? 'Imported Path of Pathing targets and generated a route.' : '');
      setModal(undefined);
      return true;
    } catch (error) {
      if (!pending.signal.aborted) {
        setDialogError(errorText(error));
        setMessage(errorText(error));
      }
      return false;
    } finally {
      if (!pending.signal.aborted) setBusy(false);
    }
  }

  function toggleCluster(mechanicName: string) {
    setClusterHighlights(previous => {
      const next = new Set(previous);
      if (!next.delete(mechanicName)) next.add(mechanicName);
      return next;
    });
  }

  function chooseEffect(node: AtlasNode, effect: number) {
    if (!plan?.allocated.has(node.id) || !node.effects.some(item => item.effect === effect)) return;
    commit({ ...plan, effects: new Map(plan.effects).set(node.id, effect) });
  }

  function commitOptimized(next: Plan) {
    if (!tree) return;
    const result = optimize(tree, next, prefs.effort);
    if (!result) { setMessage('That change would leave a selected passive unreachable.'); return; }
    commit(result);
    return result;
  }

  function choose(node: AtlasNode, action: 'primary' | 'exclude' | 'inspect', point: EffectPickerAnchor['point']) {
    if (!tree || !plan || !routes || busy) return;
    if (node.kind === 'banner' && action === 'primary') { toggleCluster(node.mechanic); return; }
    if (action === 'inspect') {
      if (node.effects.length && plan.allocated.has(node.id)) setEffectPicker({ id: node.id, point });
      return;
    }
    if (!selectable(tree, node.id)) return;
    const id = node.id;
    setMessage('');
    if (prefs.mode === 'optimize') {
      const next = commitOptimized(cycleOptimizerNode(plan, id, action === 'exclude'));
      if (next?.desired.has(id) && node.effects.length) {
        setEffectPicker({ id, point });
      }
      return;
    }
    if (plan.allocated.has(id)) {
      commit(deallocate(tree, plan, id));
      setEffectPicker(undefined);
    } else if (routes.distance.has(id)) {
      commit({ ...plan, allocated: new Set([...plan.allocated, ...routes.path(id).path]) });
      if (node.effects.length) setEffectPicker({ id, point });
    } else {
      setMessage('This passive cannot be reached around the exclusions.');
    }
  }

  function saveList(items: SavedTree[]) {
    if (writeLocal('saved', items)) setSaved(items);
    else setMessage('This browser could not save the tree locally.');
  }
  function save(name: string) {
    if (!tree || !plan) return;
    saveList([{ id: crypto.randomUUID(), name, version: tree.version, variant: tree.variant, code: encode(plan), points: plan.allocated.size }, ...saved]);
  }
  function showModal(item: Modal, value = '') {
    setEffectPicker(undefined);
    setDraft(value);
    setDialogError('');
    setCopied(false);
    setModal(item);
  }
  function savedAction(item: SavedTree, action: 'load' | 'rename' | 'duplicate' | 'delete') {
    if (action === 'load') {
      try {
        if (!versions.includes(item.version)) throw new Error('This saved tree version is unavailable.');
        void openSnapshot(item.version, item.variant, decode(item.code));
      } catch (error) { setMessage(errorText(error)); }
    } else if (action === 'duplicate') saveList([{ ...item, id: crypto.randomUUID(), name: `${item.name.slice(0, 73)} (copy)` }, ...saved]);
    else showModal({ action, item }, item.name);
  }
  function close() { if (!busy) setModal(undefined); }

  const link = tree && plan && modal === 'share' ? shareUrl(new URL(window.location.href), { version: tree.version, variant: tree.variant, plan }, tree) : '';
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setCopied(true); }
    catch { shareField.current?.focus(); shareField.current?.select(); setDialogError('Copy the selected address with Ctrl+C or Command+C.'); }
  }
  async function importLink() {
    if (!tree || !plan) return;
    setDialogError('');
    try {
      const imported = parseImport(draft, { version: tree.version, variant: tree.variant, plan }, tree.budget);
      if ('compact' in imported) {
        const { version, variant, code } = imported.compact;
        await openSnapshot(version, variant, code);
      } else {
        const { snapshot, targets, root } = imported;
        await openSnapshot(snapshot.version, snapshot.variant, snapshot.plan, targets, root);
      }
    } catch (error) { setDialogError(errorText(error)); }
  }

  return <main className="atlas-app" aria-label="Atlas Planner" style={{ '--atlas-text-scale': prefs.textSize / 100 } as CSSProperties}>
    {tree && plan && routes && workspace ? <>
      <div className="atlas-toolbar" role="group" aria-label="Atlas toolbar">
        <div className="atlas-selectors">
          <label><span className="atlas-tool-label">Tree</span><select aria-label="Atlas tree version" disabled={busy} value={`${tree.version}:${tree.variant}`}
            onChange={event => {
              const [version, variant] = event.target.value.split(':');
              if (!isVariant(variant)) return;
              // The 3.30.0c export retains all launch-day node and effect IDs and paths.
              const upgrade = tree.version === '3.30.0' && version === '3.30.0c' && tree.variant === variant;
              void openSnapshot(version, variant, upgrade ? plan : undefined);
            }}>
            {versions.flatMap(version => (['league', 'standard'] as const).map(variant => <option value={`${version}:${variant}`} key={`${version}:${variant}`}>{version} · {variantLabels[variant]}</option>))}
          </select></label>
          <div className="atlas-modes" role="group" aria-label="Planning mode">
            <button aria-pressed={prefs.mode === 'manual'} onClick={() => { setPrefs({ mode: 'manual' }); setMessage(''); }}>Manual</button>
            <button aria-pressed={prefs.mode === 'optimize'} disabled={busy} onClick={() => {
              if (prefs.mode === 'optimize') return;
              setPrefs({ mode: 'optimize' });
              setMessage('');
              if (plan.desired.size) commitOptimized(plan);
            }}>Optimize</button>
          </div>
          <label className="atlas-dark-mode"><input type="checkbox" checked={prefs.darkMode}
            onChange={event => setPrefs({ darkMode: event.target.checked })}/>Dark mode</label>
        </div>
        <div className="atlas-points" aria-live="polite">
          <span><strong>{plan.allocated.size}</strong><small>Allocated</small></span>
          <span className={plan.budget < plan.allocated.size ? 'atlas-over' : ''}><strong>{plan.budget - plan.allocated.size}</strong><small>Remaining</small></span>
        </div>
        <div className="atlas-toolbar-actions">
          <button aria-label="Undo" aria-keyshortcuts="Control+Z Meta+Z" title="Undo (Ctrl+Z / ⌘Z)" disabled={busy || !workspace.history.past.length} onClick={() => travel('undo')}><Undo2 size={16}/></button>
          <button aria-label="Redo" title="Redo" disabled={busy || !workspace.history.future.length} onClick={() => travel('redo')}><Redo2 size={16}/></button>
          <button disabled={busy || (!plan.allocated.size && !plan.desired.size && !plan.excluded.size)} onClick={() => showModal('reset')}><RotateCcw size={15}/>Reset</button>
          <span className="atlas-toolbar-divider" />
          <button onClick={() => showModal('import')} disabled={busy}><Download size={15}/>Import</button>
          <button className="atlas-screenshot-button" onClick={() => showModal('screenshot')} disabled={busy}><ImageUp size={15}/>Upload Screenshot</button>
          <button className="atlas-primary" onClick={() => showModal('share')} disabled={busy}><Share2 size={15}/>Share</button>
          <button aria-label={prefs.collapsed ? 'Show sidebar' : 'Hide sidebar'} title={prefs.collapsed ? 'Show sidebar' : 'Hide sidebar'} aria-expanded={!prefs.collapsed} onClick={() => setPrefs({ collapsed: !prefs.collapsed })}>
            {prefs.collapsed ? <PanelRightOpen size={17}/> : <PanelRightClose size={17}/>}
          </button>
        </div>
      </div>
      <div className={`atlas-workspace${prefs.collapsed ? ' atlas-collapsed' : ''}`}>
        <AtlasViewport key={`${tree.version}:${tree.variant}`} {...{ tree, plan, matches, query, mechanic, setQuery, setMechanic, routes, clusterHighlights, toggleCluster }}
          mode={prefs.mode} darkMode={prefs.darkMode} artwork={prefs.artwork} animateArtwork={animateArtwork} preview={prefs.preview} onChoose={choose}
          effectPicker={effectPicker} chooseEffect={chooseEffect} setEffectPicker={setEffectPicker} masteryColors={masteryColors} onMasteryColors={setMasteryColors}/>
        {!prefs.collapsed && <AtlasSidebar {...{ tree, plan, prefs, animateArtwork, tab, setTab, setPrefs, saved, save, savedAction }}
          setBudget={budget => commit({ ...plan, budget })}/>}
        {(message || busy) && <div className="atlas-notice" role="status">{busy ? 'Opening Atlas tree…' : message}
          {!busy && <button aria-label="Dismiss message" onClick={() => setMessage('')}><X size={14}/></button>}
        </div>}
      </div>
      {modal && <Dialog title={modal === 'share' ? 'Share Atlas tree' : modal === 'import' ? 'Import Atlas tree' : modal === 'screenshot' ? 'Import Atlas screenshot' : modal === 'reset' ? 'Reset Atlas tree'
        : modal.action === 'rename' ? 'Rename saved tree' : 'Delete saved tree'} close={close}>
        {modal === 'share' && <>
          <label htmlFor="atlas-share-link">Tree link</label><input id="atlas-share-link" ref={shareField} readOnly value={link} onFocus={event => event.target.select()}/>
          <div className="atlas-dialog-actions">
            <button className="atlas-primary" onClick={() => copy(link)}><Clipboard size={15}/>{copied ? 'Copied' : 'Copy share link'}</button>
            {tree.version === latest && plan.allocated.size <= 255 && <a href={officialUrl(plan)} target="_blank" rel="noreferrer">Open allocations on Path of Exile ↗</a>}
          </div>
        </>}
        {modal === 'import' && <form onSubmit={event => { event.preventDefault(); void importLink(); }}>
          <label htmlFor="atlas-import-link">Paste a Muzaroni, official Atlas, Path of Pathing or compatible PoE Planner link</label>
          <input id="atlas-import-link" required value={draft} onChange={event => setDraft(event.target.value)} placeholder="https://…" autoFocus />
          <div className="atlas-dialog-actions"><button type="submit" className="atlas-primary" disabled={busy}>Import tree</button></div>
        </form>}
        {modal === 'screenshot' && <AtlasScreenshotImport key={`${tree.version}:${tree.variant}`} tree={tree}
          onImport={next => {
            commit(validatePlan(tree, next));
            setPrefs({ mode: 'manual' });
            setMessage('Imported screenshot allocations. Review the tree before saving.');
            close();
          }}/>}
        {modal === 'reset' && <><p>Clear allocations, selections, and blocks from the current tree. You can undo this.</p>
          <div className="atlas-dialog-actions"><button onClick={close}>Cancel</button><button className="atlas-primary" onClick={() => { commit(emptyPlan(plan.budget)); setMessage(''); close(); }}>Reset tree</button></div>
        </>}
        {typeof modal === 'object' && (modal.action === 'rename' ?
          <form onSubmit={event => { event.preventDefault(); if (draft.trim()) { saveList(saved.map(item => item.id === modal.item.id ? { ...item, name: draft.trim() } : item)); close(); } }}>
            <label htmlFor="atlas-rename">Tree name</label><input id="atlas-rename" required maxLength={80} value={draft} onChange={event => setDraft(event.target.value)} autoFocus />
            <div className="atlas-dialog-actions"><button className="atlas-primary">Rename tree</button></div>
          </form> : <><p>Delete “{modal.item.name}” from saved trees on this device?</p>
            <div className="atlas-dialog-actions"><button onClick={close}>Cancel</button><button className="atlas-primary" onClick={() => { saveList(saved.filter(item => item.id !== modal.item.id)); close(); }}>Delete tree</button></div>
          </>)}
        {dialogError && <p className="atlas-dialog-error" role="alert">{dialogError}</p>}
      </Dialog>}
    </> : <div className="atlas-stage-message" role="status">{failure ? <>{failure} <button onClick={() => void initialize()}>Retry</button></> : 'Loading the Atlas tree…'}</div>}
  </main>;
}
