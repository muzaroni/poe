import { useEffect, useId, useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Check, X } from 'lucide-react';
import type { AtlasNode, Point } from './data';

export type PopupFooter = { text: string; tone?: 'cost' | 'refund' };

type Props = {
  node: AtlasNode;
  point: Point;
  kind: 'hover' | 'pinned' | 'chooser';
  pinReady?: boolean;
  icon?: ReactNode;
  titleColor?: string;
  footer?: PopupFooter;
  selected?: number;
  close?: () => void;
  dismiss?: () => void;
  choose?: (effect: number) => void;
};

function positionPanel(panel: HTMLDivElement, point: Point, anchored: boolean) {
  const viewport = panel.parentElement!;
  const { clientWidth: width, clientHeight: height } = viewport;
  const { offsetWidth, offsetHeight } = panel;
  const x = !anchored ? point.x : point.x + 14 + offsetWidth <= width - 8 ? point.x + 14 : point.x - offsetWidth - 14;
  const y = !anchored ? point.y : point.y + 14 + offsetHeight <= height - 8 ? point.y + 14 : point.y - offsetHeight - 14;
  panel.style.left = `${Math.max(8, Math.min(x, width - offsetWidth - 8))}px`;
  panel.style.top = `${Math.max(8, Math.min(y, height - offsetHeight - 8))}px`;
}

export default function AtlasNodePopup({ node, point, kind, pinReady, icon, titleColor, footer, selected, close, dismiss, choose }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const position = useRef<Point | undefined>(undefined);
  const drag = useRef<{ pointerId: number; offset: Point } | undefined>(undefined);
  const titleId = useId();
  const interactive = kind !== 'hover';
  const Option = choose ? 'button' : 'div';
  const wide = node.effects.length > 0 || node.stats.length > 1 || node.stats.some(stat => stat.length > 80) || node.reminder.length > 0;

  useLayoutEffect(() => {
    const element = panel.current!;
    function place() {
      positionPanel(element, position.current ?? point, !position.current);
    }
    place();
    if (!interactive) return;
    const observer = new ResizeObserver(place);
    observer.observe(element.parentElement!);
    observer.observe(element);
    return () => observer.disconnect();
  }, [interactive, node.id, point.x, point.y]);

  useLayoutEffect(() => {
    if (kind === 'hover') return;
    const element = panel.current!;
    const button = element.querySelector<HTMLButtonElement>('[aria-pressed=true]')
      ?? element.querySelector<HTMLButtonElement>('button.atlas-effect-option')
      ?? element.querySelector<HTMLButtonElement>('.atlas-popup-close');
    button?.focus({ preventScroll: true });
  }, [kind, node.id, point.x, point.y]);

  useEffect(() => {
    if (!dismiss) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !panel.current?.contains(event.target)) dismiss?.();
    }
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [dismiss]);

  function startDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current || (event.target instanceof Element && event.target.closest('button'))) return;
    const { left, top } = panel.current!.getBoundingClientRect();
    drag.current = { pointerId: event.pointerId, offset: { x: event.clientX - left, y: event.clientY - top } };
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId !== event.pointerId) return;
    const { offset } = drag.current;
    const element = panel.current!;
    const { left, top } = element.parentElement!.getBoundingClientRect();
    position.current = { x: event.clientX - left - offset.x, y: event.clientY - top - offset.y };
    positionPanel(element, position.current, false);
  }

  function stopDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId === event.pointerId) drag.current = undefined;
  }

  return <div ref={panel} className={`atlas-node-popup${wide ? ' atlas-node-popup-wide' : ''}`} data-popup={kind} data-pin-ready={pinReady || undefined}
    role={interactive ? 'dialog' : 'tooltip'} aria-labelledby={titleId}
    onKeyDown={event => {
      if (close && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }}
    onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) dismiss?.();
    }}>
    <div className="atlas-popup-header" onPointerDown={kind === 'pinned' ? startDrag : undefined}
      onPointerMove={kind === 'pinned' ? moveDrag : undefined} onLostPointerCapture={kind === 'pinned' ? stopDrag : undefined}>
      {icon}
      <div>
        <strong id={titleId} style={{ color: titleColor }}>{node.name}</strong>
        <small>{node.kind === 'banner' ? 'Atlas mastery' : node.kind === 'start' ? 'Starting point' : `${node.kind} passive · ${node.mechanic}`}</small>
      </div>
      {close && <button className="atlas-popup-close" type="button" aria-label={kind === 'pinned' ? 'Close pinned popup' : 'Close effect picker'} onClick={close}><X size={16}/></button>}
    </div>
    <div className="atlas-popup-body">
      {node.stats.length > 1
        ? <ul className="atlas-tooltip-modifiers">{node.stats.map((stat, i) => <li key={i}>{stat}</li>)}</ul>
        : node.stats.length === 1 && <p>{node.stats[0]}</p>}
      {node.effects.length > 0 && <div className="atlas-effect-options" role={choose ? 'group' : 'list'} aria-label="Passive effects">
        {node.effects.map(effect => {
          const active = selected === effect.effect;
          return <Option key={effect.effect} className={active ? 'atlas-effect-option atlas-choice-selected' : 'atlas-effect-option'}
            type={choose ? 'button' : undefined} role={choose ? undefined : 'listitem'}
            aria-pressed={choose ? active : undefined} onClick={choose && (() => choose(effect.effect))}>
            <span className="atlas-effect-check">{active && <Check size={14} aria-hidden={choose ? true : undefined}
              role={choose ? undefined : 'img'} aria-label={choose ? undefined : 'Selected'}/>}</span>
            <span>{effect.stats.join(' ')}</span>
          </Option>;
        })}
      </div>}
      {!!node.reminder.length && <div className="atlas-tooltip-details">
        <strong>Details</strong>
        {node.reminder.map((stat, index) => <p key={index}>{stat}</p>)}
      </div>}
      {footer && <footer data-tone={footer.tone}>{footer.text}</footer>}
    </div>
  </div>;
}
