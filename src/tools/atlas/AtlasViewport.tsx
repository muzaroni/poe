import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LocateFixed, Minus, Plus, Search, X } from 'lucide-react';
import type { AtlasNode, Point, Tree } from './data';
import AtlasNodePopup, { type PopupFooter } from './AtlasNodePopup';
import AtlasMasteryIcon, { masteryTint } from './AtlasMasteryIcon';
import { defaultMasteryColor, sampleMasteryColors } from './mastery';
import { hitNode, loadArtwork, makeRenderer, type Camera } from './render';
import { deallocate, type Plan, type routesFrom } from './planning';

export type EffectPickerAnchor = { id: number; point: Point };
type NodeAnchor = { node: AtlasNode; x: number; y: number };

type Props = {
  tree: Tree; plan: Plan; matches: Set<number> | null; query: string; mechanic: string;
  setQuery: (query: string) => void; setMechanic: (mechanic: string) => void;
  mode: 'manual' | 'optimize'; darkMode: boolean; artwork: boolean; animateArtwork: boolean; preview: boolean;
  clusterHighlights: ReadonlySet<string>;
  toggleCluster: (mechanic: string) => void;
  routes: ReturnType<typeof routesFrom>;
  onChoose: (node: AtlasNode, action: 'primary' | 'exclude' | 'inspect', point: Point) => void;
  effectPicker?: EffectPickerAnchor;
  chooseEffect: (node: AtlasNode, effect: number) => void;
  setEffectPicker: (anchor: EffectPickerAnchor | undefined) => void;
  masteryColors: ReadonlyMap<string, string>;
  onMasteryColors: (colors: ReadonlyMap<string, string>) => void;
};

export default function AtlasViewport(props: Props) {
  const { tree, plan, matches, query, mechanic, setQuery, setMechanic, mode, darkMode, artwork, animateArtwork, preview, clusterHighlights, toggleCluster, routes, onChoose, effectPicker, chooseEffect, setEffectPicker, masteryColors, onMasteryColors } = props;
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
  const fading = useRef(false);
  const motion = useRef({ enabled: false, lastPaint: 0, seconds: 0 });
  const [hover, setHover] = useState<NodeAnchor | null>(null);
  const [pinned, setPinned] = useState<NodeAnchor | null>(null);
  const [hideHover, setHideHover] = useState(false);
  const [altHeld, setAltHeld] = useState(false);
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
    if (shouldDrawTree || fading.current) {
      const ctx = canvas.current?.getContext('2d');
      fading.current = ctx ? painter.paintTree(ctx, width, height, dpr, camera.current, visual.current, now) : false;
    }
    const elapsed = now - animation.lastPaint;
    if (shouldDrawTree || (animate && elapsed >= 32)) {
      if (animate && animation.lastPaint) animation.seconds += Math.min(elapsed, 100) / 1000;
      animation.lastPaint = animate ? now : 0;
      const ctx = backdrop.current?.getContext('2d');
      if (ctx) painter.paintBackdrop(ctx, width, height, dpr, camera.current, visual.current.artwork, animation.seconds);
    }
    if (animate || fading.current) frame.current = requestAnimationFrame(paint);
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
      setEffectPicker(undefined);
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
      const palette = sampleMasteryColors(tree, images);
      render.current = makeRenderer(tree, images, palette);
      onMasteryColors(palette);
      setLoaded(true);
      queueDraw();
    }).catch(() => { if (active) setFailure(true); });
    return () => { active = false; };
  }, [tree, artAttempt, onMasteryColors]);

  useEffect(() => {
    function trackModifiers(event: KeyboardEvent) {
      if (event.key === 'Control') setHideHover(event.ctrlKey);
      setAltHeld(event.altKey);
    }
    function clearModifiers() {
      setHideHover(false);
      setAltHeld(false);
    }
    window.addEventListener('keydown', trackModifiers);
    window.addEventListener('keyup', trackModifiers);
    window.addEventListener('blur', clearModifiers);
    return () => {
      window.removeEventListener('keydown', trackModifiers);
      window.removeEventListener('keyup', trackModifiers);
      window.removeEventListener('blur', clearModifiers);
    };
  }, []);

  const effectNode = effectPicker && plan.allocated.has(effectPicker.id) ? tree.nodes.get(effectPicker.id) : undefined;
  const mechanicIcon = tree.clusterIcons.get(mechanic);
  const hoverNode = effectNode ? undefined : hover?.node;

  function routeFor(node?: AtlasNode) {
    return mode === 'manual' && node && node.kind !== 'start' && !plan.allocated.has(node.id) && routes.distance.has(node.id)
      ? routes.path(node.id) : undefined;
  }
  function removalFor(node?: AtlasNode) {
    return mode === 'manual' && node && plan.allocated.has(node.id) ? deallocate(tree, plan, node.id) : undefined;
  }
  const route = routeFor(hoverNode);
  const removal = removalFor(hoverNode);

  function popupFooter(node: AtlasNode): PopupFooter | undefined {
    if (node.kind === 'start' || node.effects.length) return;
    if (node.kind === 'banner') return { text: clusterHighlights.has(node.mechanic) ? 'Click to clear cluster highlights' : 'Click to highlight matching clusters' };
    if (mode === 'optimize') return { text: plan.excluded.has(node.id) ? 'Click to reset' : plan.desired.has(node.id) ? 'Click to block' : 'Click to select' };
    if (plan.excluded.has(node.id)) return { text: 'Excluded' };
    if (plan.allocated.has(node.id)) {
      const next = node === hoverNode ? removal : removalFor(node);
      const refundCount = next ? plan.allocated.size - next.allocated.size : 0;
      return { text: `Refund ${refundCount} ${refundCount === 1 ? 'point' : 'points'}`, tone: preview ? 'refund' : undefined };
    }
    const path = node === hoverNode ? route : routeFor(node);
    return path ? { text: `+${path.path.length} ${path.path.length === 1 ? 'point' : 'points'}`, tone: 'cost' } : { text: 'No available route' };
  }

  function popupProps(node: AtlasNode) {
    return {
      node,
      selected: plan.effects.get(node.id),
      icon: node.kind === 'banner' ? <AtlasMasteryIcon tree={tree} icon={node.icon}/> : undefined,
      titleColor: node.kind === 'banner' ? masteryColors.get(node.mechanic) ?? defaultMasteryColor : undefined,
      footer: popupFooter(node),
    };
  }

  useLayoutEffect(() => {
    motion.current.enabled = animateArtwork;
    visual.current = {
      plan, matches, clusterHighlights, artwork, darkMode, hovered: effectNode?.id ?? hoverNode?.id, optimizing: mode === 'optimize',
      pinTarget: altHeld ? hoverNode?.id : undefined,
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
    setEffectPicker(undefined);
    setHover(null);
    canvas.current?.focus({ preventScroll: true });
  }

  return <div className="atlas-viewport" data-dark-mode={darkMode || undefined} ref={host} aria-label="Atlas tree viewport">
    <canvas ref={backdrop} className="atlas-backdrop" aria-hidden="true" />
    <canvas ref={canvas} data-interaction={dragging ? 'drag' : undefined}
      aria-label="Interactive Atlas tree"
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
        setHideHover(event.ctrlKey);
        setAltHeld(event.altKey);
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
        if (!node) return;
        if (event.altKey) {
          setEffectPicker(undefined);
          setPinned({ node, x, y });
        } else onChoose(node, 'primary', { x, y });
      }}
      onLostPointerCapture={() => { drag.current = null; setDragging(false); }}
      onPointerCancel={() => { drag.current = null; setDragging(false); setHover(null); }}
      onPointerLeave={() => setHover(null)}
      onContextMenu={event => {
        event.preventDefault();
        const { x, y } = point(event);
        const node = nodeAt(x, y);
        if (node) setHover({ node, x, y });
        if (loaded && node) onChoose(node, mode === 'optimize' ? 'exclude' : 'inspect', { x, y });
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
      {mechanicIcon && <button className="atlas-cluster-toggle" type="button" aria-pressed={clusterHighlights.has(mechanic)}
        style={masteryTint(masteryColors.get(mechanic))}
        aria-label={`Highlight ${mechanic} clusters`} title={`Highlight ${mechanic} clusters`} onClick={() => toggleCluster(mechanic)}><AtlasMasteryIcon tree={tree} icon={mechanicIcon}/></button>}
      {matches && <span className="atlas-match-count" role="status">{matches.size} {matches.size === 1 ? 'match' : 'matches'}</span>}
    </div>
    {!loaded && <div className="atlas-stage-message">{failure ? <>Could not load the Atlas artwork. <button onClick={() => setArtAttempt(i => i + 1)}>Retry</button></> : 'Loading Atlas artwork…'}</div>}
    {loaded && hover && hoverNode && !hideHover && pinned?.node.id !== hoverNode.id &&
      <AtlasNodePopup kind="hover" point={hover} pinReady={altHeld} {...popupProps(hoverNode)}/>}
    {loaded && pinned && <AtlasNodePopup key={`pinned-${pinned.node.id}`} kind="pinned" point={pinned} {...popupProps(pinned.node)}
      close={() => { setPinned(null); canvas.current?.focus({ preventScroll: true }); }}/>}
    {loaded && effectNode && effectPicker && <AtlasNodePopup key={`chooser-${effectNode.id}`} kind="chooser" point={effectPicker.point}
      {...popupProps(effectNode)} close={closeEffects} dismiss={() => setEffectPicker(undefined)}
      choose={effect => chooseEffect(effectNode, effect)}/>}
    <div className="atlas-viewport-footer">
      <div className="atlas-zoom" aria-label="Tree zoom">
        <button aria-label="Zoom out" title="Zoom out" onClick={() => zoomCenter(.8)}><Minus size={15}/></button>
        <output aria-label="Zoom level">{zoom}%</output>
        <button aria-label="Zoom in" title="Zoom in" onClick={() => zoomCenter(1.25)}><Plus size={15}/></button>
        <button aria-label="Fit tree" title="Fit tree" onClick={fit}><LocateFixed size={16}/></button>
      </div>
      <div className="atlas-popup-shortcuts" aria-label="Popup shortcuts">
        <span><kbd>Ctrl</kbd> Hide popup</span>
        <span><kbd>Alt</kbd> + click to pin</span>
      </div>
        {mode === 'optimize' && <ul className="atlas-legend" aria-label="Node states">
          <li><i className="atlas-dot"/>Allocated</li>
          <li><i className="atlas-dot desired"/>LMB - Select</li>
          <li><i className="atlas-dot excluded"/>RMB - block</li>
        </ul>}
    </div>
  </div>;
}
