import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CircleDot, LocateFixed, Minus, Plus, Search, X } from 'lucide-react';
import type { AtlasNode, Point, Tree } from './data';
import AtlasEffectPicker from './AtlasEffectPicker';
import { hitNode, loadArtwork, makeRenderer, type Camera } from './render';
import { deallocate, type Plan, type routesFrom } from './planning';

export type EffectPickerAnchor = { id: number; point: Point };

type Props = {
  tree: Tree; plan: Plan; matches: Set<number> | null; query: string; mechanic: string;
  setQuery: (query: string) => void; setMechanic: (mechanic: string) => void;
  mode: 'manual' | 'optimize'; artwork: boolean; animateArtwork: boolean; preview: boolean;
  clusterHighlights: ReadonlySet<string>;
  toggleCluster: (mechanic: string) => void;
  routes: ReturnType<typeof routesFrom>;
  focus: { id: number } | null;
  onChoose: (node: AtlasNode, action: 'primary' | 'exclude' | 'lock' | 'inspect', point?: Point) => void;
  effectPicker?: EffectPickerAnchor;
  chooseEffect: (node: AtlasNode, effect: number) => void;
  dismissEffects: () => void;
};

export default function AtlasViewport(props: Props) {
  const { tree, plan, matches, query, mechanic, setQuery, setMechanic, mode, artwork, animateArtwork, preview, clusterHighlights, toggleCluster, routes, focus, onChoose, effectPicker, chooseEffect, dismissEffects } = props;
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const backdrop = useRef<HTMLCanvasElement>(null);
  const camera = useRef<Camera>({ x: 0, y: 0, scale: 1 });
  const size = useRef({ width: 1, height: 1, fit: 1, dpr: 1 });
  const atFit = useRef(true);
  const drag = useRef<{ pointer: number; x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null);
  const render = useRef<ReturnType<typeof makeRenderer> | null>(null);
  const frame = useRef(0);
  const dirty = useRef(true);
  const motion = useRef({ enabled: false, lastPaint: 0, seconds: 0 });
  const [hover, setHover] = useState<{ node: AtlasNode; x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [loaded, setLoaded] = useState(false);
  const [failure, setFailure] = useState(false);
  const [artAttempt, setArtAttempt] = useState(0);
  const { bounds } = tree;
  const centerX = (bounds.left + bounds.right) / 2;
  const centerY = (bounds.top + bounds.bottom) / 2;
  const visual = useRef<Parameters<ReturnType<typeof makeRenderer>['paintTree']>[5]>(null!);

  function queueDraw() {
    dirty.current = true;
    if (!frame.current) frame.current = requestAnimationFrame(paint);
  }

  function paint(now: number) {
    frame.current = 0;
    const painter = render.current;
    if (!painter) return;
    const shouldDrawTree = dirty.current;
    dirty.current = false;
    const animation = motion.current;
    const animate = visual.current.artwork && painter.hasBackdrop && animation.enabled;
    const { width, height, dpr } = size.current;
    if (shouldDrawTree) {
      const ctx = canvas.current?.getContext('2d');
      if (ctx) painter.paintTree(ctx, width, height, dpr, camera.current, visual.current);
    }
    const elapsed = now - animation.lastPaint;
    if (shouldDrawTree || (animate && elapsed >= 32)) {
      if (animate && animation.lastPaint) animation.seconds += Math.min(elapsed, 100) / 1000;
      animation.lastPaint = animate ? now : 0;
      const ctx = backdrop.current?.getContext('2d');
      if (ctx) painter.paintBackdrop(ctx, width, height, dpr, camera.current, visual.current.artwork, animation.seconds);
    }
    if (animate) frame.current = requestAnimationFrame(paint);
  }

  function fit() {
    const { width, height, fit: scale } = size.current;
    camera.current = { x: width / 2 - centerX * scale, y: height / 2 - centerY * scale, scale };
    atFit.current = true;
    setHover(null);
    setZoom(100);
    queueDraw();
  }

  function zoomAt(factor: number, x: number, y: number) {
    const current = camera.current;
    const scale = Math.min(size.current.fit * 20, Math.max(size.current.fit * .55, current.scale * factor));
    const ratio = scale / current.scale;
    camera.current = { x: x - (x - current.x) * ratio, y: y - (y - current.y) * ratio, scale };
    atFit.current = false;
    setZoom(Math.round(scale / size.current.fit * 100));
    queueDraw();
  }

  function zoomCenter(factor: number) { setHover(null); zoomAt(factor, size.current.width / 2, size.current.height / 2); }

  useLayoutEffect(() => {
    const element = host.current!;
    const surface = canvas.current!;
    const background = backdrop.current!;
    const observer = new ResizeObserver(() => {
      const { width, height } = element.getBoundingClientRect();
      const dpr = Math.min(devicePixelRatio, 2);
      const old = size.current;
      const fitScale = Math.min(Math.max(1, width - 48) / (bounds.right - bounds.left), Math.max(1, height - 58) / (bounds.bottom - bounds.top));
      size.current = { width, height, dpr, fit: fitScale };
      surface.width = background.width = Math.round(width * dpr);
      surface.height = background.height = Math.round(height * dpr);
      if (atFit.current) fit();
      else {
        camera.current.x += (width - old.width) / 2;
        camera.current.y += (height - old.height) / 2;
        setZoom(Math.round(camera.current.scale / fitScale * 100));
        queueDraw();
      }
    });
    observer.observe(element);
    function wheel(event: WheelEvent) {
      event.preventDefault();
      dismissEffects();
      const rect = surface.getBoundingClientRect();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 300 : 1);
      zoomAt(Math.exp(-Math.max(-250, Math.min(250, delta)) * .0018), event.clientX - rect.left, event.clientY - rect.top);
      setHover(null);
    }
    surface.addEventListener('wheel', wheel, { passive: false });
    return () => {
      observer.disconnect();
      surface.removeEventListener('wheel', wheel);
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [tree]);

  useEffect(() => {
    let active = true;
    setFailure(false);
    loadArtwork(tree).then(images => {
      if (!active) return;
      render.current = makeRenderer(tree, images);
      setLoaded(true);
      queueDraw();
    }).catch(() => { if (active) setFailure(true); });
    return () => { active = false; };
  }, [tree, artAttempt]);

  useEffect(() => {
    if (!focus) return;
    const node = tree.nodes.get(focus.id);
    if (!node) return;
    const { width, height, fit: fitScale } = size.current;
    const scale = Math.max(camera.current.scale, fitScale * 3);
    camera.current = { x: width / 2 - node.x * scale, y: height / 2 - node.y * scale, scale };
    atFit.current = false;
    setZoom(Math.round(scale / fitScale * 100));
    setHover(null);
    queueDraw();
  }, [focus, tree]);

  const effectNode = effectPicker && plan.allocated.has(effectPicker.id) ? tree.nodes.get(effectPicker.id) : undefined;
  const hoverId = effectNode ? undefined : hover?.node.id;
  const route = hoverId !== undefined && !plan.allocated.has(hoverId) && routes.distance.has(hoverId)
    && hover?.node.kind !== 'start' ? routes.path(hoverId) : null;
  const removal = hoverId !== undefined && mode === 'manual' && !hover?.node.effects.length && plan.allocated.has(hoverId) ? deallocate(tree, plan, hoverId) : undefined;
  const refundCount = removal ? plan.allocated.size - removal.allocated.size : 0;
  useLayoutEffect(() => {
    motion.current.enabled = animateArtwork;
    visual.current = {
      plan, matches, clusterHighlights, artwork, hovered: effectNode?.id ?? hoverId, focused: focus?.id,
      preview: preview && route ? [route.anchor, ...route.path] : [],
      refund: new Set(preview && removal ? [...plan.allocated].filter(id => !removal.allocated.has(id)) : []),
    };
    queueDraw();
  });

  function point(event: React.PointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  function nodeAt(x: number, y: number) {
    const view = camera.current;
    return hitNode(tree, (x - view.x) / view.scale, (y - view.y) / view.scale, view.scale);
  }
  function closeEffects() {
    dismissEffects();
    setHover(null);
    canvas.current?.focus({ preventScroll: true });
  }
  const effectRefund = effectNode && mode === 'manual' ? deallocate(tree, plan, effectNode.id) : undefined;

  return <div className="atlas-viewport" ref={host} aria-label="Atlas tree viewport">
    <canvas ref={backdrop} className="atlas-backdrop" aria-hidden="true" />
    <canvas ref={canvas} data-interaction={dragging ? 'drag' : loaded && hover ? 'node' : undefined}
      aria-label="Interactive Atlas tree. Use the Nodes tab for a searchable keyboard-accessible list."
      tabIndex={0}
      onKeyDown={event => {
        const offsets: Record<string, [number, number]> = { ArrowLeft: [70, 0], ArrowRight: [-70, 0], ArrowUp: [0, 70], ArrowDown: [0, -70] };
        const offset = offsets[event.key];
        if (offset) {
          event.preventDefault();
          atFit.current = false;
          camera.current.x += offset[0];
          camera.current.y += offset[1];
          queueDraw();
        } else if (event.key === '+' || event.key === '=') zoomCenter(1.25);
        else if (event.key === '-') zoomCenter(.8);
        else if (event.key === '0') fit();
      }}
      onPointerDown={event => {
        if (event.button !== 0 && event.button !== 1) return;
        const { x, y } = point(event);
        drag.current = { pointer: event.pointerId, x, y, cx: camera.current.x, cy: camera.current.y, moved: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const { x, y } = point(event);
        const gesture = drag.current;
        if (gesture && gesture.pointer === event.pointerId) {
          const dx = x - gesture.x;
          const dy = y - gesture.y;
          if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
          if (!gesture.moved) setDragging(true);
          gesture.moved = true;
          atFit.current = false;
          camera.current.x = gesture.cx + dx;
          camera.current.y = gesture.cy + dy;
          setHover(null);
          queueDraw();
          return;
        }
        const node = nodeAt(x, y);
        setHover(node ? { node, x, y } : null);
      }}
      onPointerUp={event => {
        const gesture = drag.current;
        if (!gesture || gesture.pointer !== event.pointerId) return;
        drag.current = null;
        setDragging(false);
        const { x, y } = point(event);
        const node = nodeAt(x, y);
        if (event.pointerType === 'mouse') setHover(node ? { node, x, y } : null);
        if (gesture.moved || event.button !== 0 || !loaded) return;
        if (node) onChoose(node, event.shiftKey ? 'lock' : event.altKey ? 'inspect' : 'primary', { x, y });
      }}
      onLostPointerCapture={() => { drag.current = null; setDragging(false); }}
      onPointerCancel={() => { drag.current = null; setDragging(false); setHover(null); }}
      onPointerLeave={() => setHover(null)}
      onContextMenu={event => {
        event.preventDefault();
        const { x, y } = point(event);
        const node = nodeAt(x, y);
        if (node) setHover({ node, x, y });
        if (loaded && node && mode === 'optimize') onChoose(node, 'exclude');
        else if (loaded && node) onChoose(node, 'inspect');
      }} />
    <div className="atlas-filters">
      <div className="atlas-search">
        <Search size={15} aria-hidden="true" />
        <input type="search" aria-label="Search Atlas passives" placeholder="Search passives or modifiers" value={query} onChange={event => setQuery(event.target.value)} />
        {query && <button type="button" className="atlas-clear" aria-label="Clear search" onClick={() => setQuery('')}><X size={14}/></button>}
      </div>
      <select aria-label="Highlight a mechanic" value={mechanic} onChange={event => setMechanic(event.target.value)}>
        <option value="">All mechanics</option>
        {tree.mechanics.map(name => <option key={name}>{name}</option>)}
      </select>
      {tree.clusterMechanics.has(mechanic) && <button className="atlas-cluster-toggle" type="button" aria-pressed={clusterHighlights.has(mechanic)}
        aria-label={`Highlight ${mechanic} clusters`} title={`Highlight ${mechanic} clusters`} onClick={() => toggleCluster(mechanic)}><CircleDot size={19}/></button>}
      {matches && <span className="atlas-match-count" role="status">{matches.size} {matches.size === 1 ? 'match' : 'matches'}</span>}
    </div>
    {!loaded && <div className="atlas-stage-message">{failure ? <>Could not load the Atlas artwork. <button onClick={() => setArtAttempt(i => i + 1)}>Retry</button></> : 'Loading Atlas artwork…'}</div>}
    {loaded && hover && !effectNode && <div className="atlas-tooltip" role="tooltip" style={{
      left: Math.max(8, Math.min(size.current.width - 322, hover.x + 16)), top: hover.y > size.current.height * .55 ? undefined : Math.max(8, hover.y + 16),
      bottom: hover.y > size.current.height * .55 ? Math.max(8, size.current.height - hover.y + 14) : undefined,
    }}>
      <strong>{hover.node.name}</strong>
      <small>{hover.node.kind === 'banner' ? 'Mechanic' : hover.node.kind === 'start' ? 'Starting point' : `${hover.node.kind} passive`}{hover.node.kind !== 'banner' && hover.node.kind !== 'start' && ` · ${hover.node.mechanic}`}</small>
      {(hover.node.effects.find(effect => effect.effect === plan.effects.get(hover.node.id))?.stats ?? hover.node.stats).map((stat, i) => <p key={i}>{stat}</p>)}
      {hover.node.effects.length > 0 && mode === 'optimize' && plan.allocated.has(hover.node.id) && <p>Alt-click to choose an effect.</p>}
      {!!hover.node.reminder.length && <details open><summary>Details</summary>{hover.node.reminder.map((stat, i) => <p key={i}>{stat}</p>)}</details>}
      {hover.node.kind === 'banner' && <footer>{clusterHighlights.has(hover.node.mechanic) ? 'Click to clear cluster highlights' : 'Click to highlight matching clusters'}</footer>}
      {hover.node.kind !== 'start' && hover.node.kind !== 'banner' && <footer className={removal && preview ? 'atlas-refund' : undefined}>
        {hover.node.effects.length > 0 && mode === 'manual' && plan.allocated.has(hover.node.id) ? 'Click to choose an effect'
          : plan.locked.has(hover.node.id) ? 'Locked' : plan.excluded.has(hover.node.id) ? 'Excluded' : plan.allocated.has(hover.node.id)
          ? mode === 'manual' ? removal ? `Refund ${refundCount} ${refundCount === 1 ? 'point' : 'points'}` : 'Supports a locked passive' : 'Allocated'
          : route ? `+${route.path.length} ${route.path.length === 1 ? 'point' : 'points'}${mode === 'optimize' ? ' from current tree' : ''}` : 'No available route'}
      </footer>}
    </div>}
    {effectPicker && effectNode && <AtlasEffectPicker key={effectNode.id} node={effectNode} point={effectPicker.point}
      selected={plan.effects.get(effectNode.id)} dismiss={dismissEffects} close={closeEffects}
      choose={effect => { chooseEffect(effectNode, effect); closeEffects(); }}
      refund={mode === 'manual' ? () => { onChoose(effectNode, 'primary'); closeEffects(); } : undefined}
      refundCount={effectRefund ? plan.allocated.size - effectRefund.allocated.size : 0}/>}
    <div className="atlas-viewport-footer">
      <div className="atlas-zoom" aria-label="Tree zoom">
        <button aria-label="Zoom out" title="Zoom out" onClick={() => zoomCenter(.8)}><Minus size={15}/></button>
        <output aria-label="Zoom level">{zoom}%</output>
        <button aria-label="Zoom in" title="Zoom in" onClick={() => zoomCenter(1.25)}><Plus size={15}/></button>
        <button aria-label="Fit tree" title="Fit tree" onClick={fit}><LocateFixed size={16}/></button>
      </div>
      <div className="atlas-help">
        {mode === 'optimize' && <ul className="atlas-legend" aria-label="Node states">
          {(['allocated', 'desired', 'excluded', 'locked'] as const).map(state => <li key={state}><i className={`atlas-dot ${state}`} />{state}</li>)}
        </ul>}
        {mode === 'manual' ? 'Click to allocate or refund · Right-click to inspect' : 'Click to mark desired · Right-click to exclude'}
        <span>Shift-click to lock · Drag to pan · Scroll to zoom</span>
      </div>
    </div>
  </div>;
}
