import { useCallback, useEffect, useRef, useState } from 'react';
import screenshotExample from '../../assets/atlas/screenshot-example.png?url';
import type { Tree } from './data';
import { connected, type Plan } from './planning';
import { readAtlasScreenshot } from './screenshot';

type Match = Awaited<ReturnType<typeof readAtlasScreenshot>>;

export default function AtlasScreenshotImport({ tree, onImport }: { tree: Tree; onImport: (plan: Plan) => void }) {
  const [result, setResult] = useState<Match>();
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [effects, setEffects] = useState<Plan['effects']>(new Map());
  const [working, setWorking] = useState(false);
  const matching = useRef(false);
  const [error, setError] = useState('');
  const allocated = result && connected(tree, new Set([...result.plan.allocated, ...checked]));
  const effectNodes = [...(allocated ?? [])].map(id => tree.nodes.get(id)!).filter(node => node.effects.length > 0);

  function chooseEffect(id: number, effect?: number) {
    setEffects(current => {
      const next = new Map(current);
      if (effect === undefined) next.delete(id);
      else next.set(id, effect);
      return next;
    });
  }

  const choose = useCallback(async (file?: File) => {
    if (!file || matching.current) return;
    matching.current = true;
    setWorking(true);
    setError('');
    setResult(undefined);
    setChecked(new Set());
    setEffects(new Map());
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
      <li>Open your <strong>Atlas tree</strong> in-game.</li>
      <li>Type <kbd aria-label="backslash">{'\\'}</kbd> in the Atlas search bar. This darkens the tree so the <strong className="atlas-screenshot-paths">blue paths</strong> stand out.</li>
      <li>Capture the <strong>full tree</strong> for the best match. A crop can work if it includes the <strong>Atlas center</strong> and <strong className="atlas-screenshot-paths">visible allocated paths</strong>.</li>
    </ul>
    <p className="atlas-screenshot-paste">Paste a screenshot with <kbd>Ctrl+V</kbd> (<kbd>⌘V</kbd> on Mac) or choose an image file.</p>
    <input className="atlas-screenshot-file" aria-label="Choose Atlas screenshot" type="file" accept="image/png,image/jpeg,image/webp" disabled={working}
      onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void choose(file); }}/>
    {working && <p role="status">Matching Atlas paths…</p>}
    {error && <p className="atlas-dialog-error" role="alert">{error}</p>}
    {result && allocated && <div className="atlas-screenshot-review">
      <p role="status"><strong>{allocated.size} connected allocations detected.</strong> A cropped screenshot can only recover visible nodes connected to the center.</p>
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
      {effectNodes.length > 0 && <section className="atlas-screenshot-effects" aria-labelledby="atlas-screenshot-effects-heading">
        <h3 id="atlas-screenshot-effects-heading">Choose passive effects</h3>
        <p>You can also make these choices on the tree after importing.</p>
        {effectNodes.map(node => <fieldset key={node.id}>
          <legend>{node.name}</legend>
          {node.effects.map(effect => <label key={effect.effect}>
            <input type="radio" name={`atlas-screenshot-effect-${node.id}`} checked={effects.get(node.id) === effect.effect}
              onChange={() => chooseEffect(node.id, effect.effect)}/>
            {effect.stats.join(' ')}
          </label>)}
          <label>
            <input type="radio" name={`atlas-screenshot-effect-${node.id}`} checked={!effects.has(node.id)}
              onChange={() => chooseEffect(node.id)}/>
            Choose later
          </label>
        </fieldset>)}
      </section>}
      <p>Import replaces the current plan. You can undo it or save the imported tree from the sidebar.</p>
      <div className="atlas-dialog-actions"><button className="atlas-primary" onClick={() => onImport({
        ...result.plan,
        allocated,
        effects: new Map([...effects].filter(([id]) => allocated.has(id))),
      })}>Import allocations</button></div>
    </div>}
    {!result && <figure className="atlas-screenshot-example">
      <figcaption>Example screenshot</figcaption>
      <img src={screenshotExample} width={1157} height={1133} alt="Zoomed-out in-game Atlas tree with bright blue allocated paths against darkened nodes." />
    </figure>}
  </div>;
}
