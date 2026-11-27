import { useEffect, useLayoutEffect, useRef } from 'react';
import { Check, X } from 'lucide-react';
import type { AtlasNode, Point } from './data';

type Props = {
  node: AtlasNode;
  point: Point;
  selected?: number;
  dismiss: () => void;
  close: () => void;
  choose: (effect: number) => void;
  refund?: () => void;
  refundCount: number;
};

export default function AtlasEffectPicker({ node, point, selected, dismiss, close, choose, refund, refundCount }: Props) {
  const panel = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = panel.current!;
    const viewport = element.parentElement!;
    function place() {
      const { width, height } = viewport.getBoundingClientRect();
      const { offsetWidth, offsetHeight } = element;
      const x = point.x + 12 + offsetWidth <= width - 8 ? point.x + 12 : point.x - offsetWidth - 12;
      const y = point.y + 12 + offsetHeight <= height - 8 ? point.y + 12 : point.y - offsetHeight - 12;
      element.style.left = `${Math.max(8, Math.min(x, width - offsetWidth - 8))}px`;
      element.style.top = `${Math.max(8, Math.min(y, height - offsetHeight - 8))}px`;
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(viewport);
    observer.observe(element);
    const option = element.querySelector<HTMLButtonElement>('[aria-pressed=true]') ?? element.querySelector<HTMLButtonElement>('.atlas-effect-option');
    option?.focus({ preventScroll: true });
    return () => observer.disconnect();
  }, [point]);

  useEffect(() => {
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !panel.current?.contains(event.target)) dismiss();
    }
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [dismiss]);

  return <div ref={panel} className="atlas-effect-picker" role="dialog" aria-labelledby="atlas-effect-title"
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } }}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) dismiss(); }}>
    <div className="atlas-effect-header">
      <div><h2 id="atlas-effect-title">{node.name}</h2><span>Choose a passive effect</span></div>
      <button type="button" aria-label="Close effect picker" onClick={close}><X size={16}/></button>
    </div>
    <div className="atlas-effect-options" role="group" aria-label="Passive effects">
      {node.effects.map(effect => <button type="button" className="atlas-effect-option" key={effect.effect}
        aria-pressed={selected === effect.effect} onClick={() => choose(effect.effect)}>
        <span className="atlas-effect-check" aria-hidden="true">{selected === effect.effect && <Check size={14}/>}</span>
        <span>{effect.stats.join(' ')}</span>
      </button>)}
    </div>
    {refund && <div className="atlas-effect-footer">
      <button type="button" onClick={refund} disabled={!refundCount}>
        {refundCount ? `Refund ${refundCount} ${refundCount === 1 ? 'point' : 'points'}` : 'Refund blocked by locked passives'}
      </button>
    </div>}
  </div>;
}
