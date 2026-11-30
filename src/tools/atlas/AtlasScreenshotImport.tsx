import { useCallback, useEffect, useRef, useState } from 'react';
import screenshotExample from '../../assets/atlas/screenshot-example.png?url';
import type { Tree } from './data';
import { connected, type Plan } from './planning';
import { readAtlasScreenshot } from './screenshot';

type Match = Awaited<ReturnType<typeof readAtlasScreenshot>>;

export default function AtlasScreenshotImport({ tree, onImport }: { tree: Tree; onImport: (plan: Plan) => void }) {
  const [result, setResult] = useState<Match>();
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [remaining, setRemaining] = useState('');
  const [working, setWorking] = useState(false);
  const matching = useRef(false);
  const [error, setError] = useState('');
  const allocated = result && connected(tree, new Set([...result.plan.allocated, ...checked]));
  const remainingPoints = remaining === '' ? undefined : Number(remaining);
  const validCount = remainingPoints !== undefined && Number.isInteger(remainingPoints) && remainingPoints >= 0 && remainingPoints <= tree.budget;
  const effectCount = allocated && [...allocated].filter(id => tree.nodes.get(id)?.effects.length).length;

  const choose = useCallback(async (file?: File) => {
    if (!file || matching.current) return;
    matching.current = true;
    setWorking(true);
    setError('');
    setResult(undefined);
    setChecked(new Set());
    setRemaining('');
    try { setResult(await readAtlasScreenshot(file, tree)); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not import this screenshot.'); }
    finally {
      matching.current = false;
      setWorking(false);
    }
  }, [tree]);

  useEffect(() => {
    function paste(event: ClipboardEvent) {
      const file = Array.from(event.clipboardData?.files ?? []).find(file => file.type.startsWith('image/'));
      if (!file) return;
      event.preventDefault();
      void choose(file);
    }

    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, [choose]);

  return <div className="atlas-screenshot">
    <ul className="atlas-screenshot-steps">
      <li>Open your Atlas tree in-game.</li>
      <li>Type <kbd aria-label="backslash">{'\\'}</kbd> in the Atlas search bar. This darkens the tree so the blue paths stand out.</li>
      <li>Zoom all the way out and capture the entire tree in one screenshot.</li>
    </ul>
    <p>Paste a screenshot with <kbd>Ctrl+V</kbd> (<kbd>⌘V</kbd> on Mac) or choose an image file.</p>
    <input className="atlas-screenshot-file" aria-label="Choose Atlas screenshot" type="file" accept="image/png,image/jpeg,image/webp" disabled={working}
      onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void choose(file); }}/>
    {working && <p role="status">Matching Atlas paths…</p>}
    {error && <p className="atlas-dialog-error" role="alert">{error}</p>}
    {result && allocated && <div className="atlas-screenshot-review">
      <p role="status"><strong>{allocated.size} connected allocations detected.</strong> Compare this count with the in-game counter before importing.</p>
      <label htmlFor="atlas-screenshot-points">Points left in screenshot (optional)</label>
      <input id="atlas-screenshot-points" type="number" min={0} max={tree.budget} value={remaining} onChange={event => setRemaining(event.target.value)}/>
      {validCount && allocated.size !== tree.budget - remainingPoints && <p role="status">The screenshot count implies {tree.budget - remainingPoints} allocations. Review the suggested nodes or try a clearer screenshot.</p>}
      {!!result.uncertain.length && <fieldset>
        <legend>Possible additional nodes</legend>
        {result.uncertain.map(id => {
          const node = tree.nodes.get(id)!;
          return <label key={id}><input type="checkbox" checked={checked.has(id)} onChange={event => {
            const next = new Set(checked);
            if (event.target.checked) next.add(id);
            else next.delete(id);
            setChecked(next);
          }}/>{node.name}{node.stats.length > 0 && <small>{node.stats.join(' · ')}</small>}</label>;
        })}
      </fieldset>}
      {[...checked].some(id => !allocated.has(id)) && <p>Some checked nodes have no detected connection and will be skipped.</p>}
      {!!effectCount && <p>Choose effects for {effectCount} imported {effectCount === 1 ? 'passive' : 'passives'} on the tree after importing.</p>}
      <p>Import replaces the current plan. You can undo it or save the imported tree from the sidebar.</p>
      <div className="atlas-dialog-actions"><button className="atlas-primary" onClick={() => onImport({ ...result.plan, allocated })}>Import allocations</button></div>
    </div>}
    {!result && <figure className="atlas-screenshot-example">
      <figcaption>Example screenshot</figcaption>
      <img src={screenshotExample} width={1157} height={1133} alt="Zoomed-out in-game Atlas tree with bright blue allocated paths against darkened nodes." />
    </figure>}
  </div>;
}
