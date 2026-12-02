import { useRef, useState, type PointerEvent } from 'react';
import { cropGameFrame, type CropArea } from './game-capture';

type Point = { x: number; y: number };
type Selection = { start: Point; end: Point };

export default function CaptureCrop({ frame, initialArea, onScan, onCancel }: {
  frame: HTMLCanvasElement;
  initialArea?: CropArea;
  onScan: (file: File, area: CropArea) => void;
  onCancel: () => void;
}) {
  const [preview] = useState(() => frame.toDataURL('image/png'));
  const [selection, setSelection] = useState<Selection | undefined>(() => initialArea && ({
    start: { x: initialArea.x, y: initialArea.y },
    end: { x: initialArea.x + initialArea.width, y: initialArea.y + initialArea.height },
  }));
  const [encoding, setEncoding] = useState(false);
  const [error, setError] = useState('');
  const drag = useRef<{ pointer: number; start: Point } | undefined>(undefined);
  const area = selection && {
    x: Math.min(selection.start.x, selection.end.x),
    y: Math.min(selection.start.y, selection.end.y),
    width: Math.abs(selection.end.x - selection.start.x),
    height: Math.abs(selection.end.y - selection.start.y),
  };
  const valid = area && area.width * frame.width >= 40 && area.height * frame.height >= 40;

  function point(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const clamp = (value: number) => Math.min(1, Math.max(0, value));
    return {
      x: clamp((event.clientX - bounds.left) / bounds.width),
      y: clamp((event.clientY - bounds.top) / bounds.height),
    };
  }

  function scan() {
    if (!valid || !area || encoding) return;
    setEncoding(true);
    setError('');
    void cropGameFrame(frame, area).then(
      file => onScan(file, area),
      () => {
        setError('Could not crop this capture.');
        setEncoding(false);
      },
    );
  }
  return <section className="warrant-capture" aria-label="Crop the mercenary panel">
    <p>Drag around the whole mercenary panel, from the name at the top to the last skill row.</p>
    <div className="warrant-capture-frame" onPointerDown={event => {
      if (event.button !== 0 || encoding) return;
      const start = point(event);
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointer: event.pointerId, start };
      setSelection({ start, end: start });
    }} onPointerMove={event => {
      if (drag.current?.pointer === event.pointerId) setSelection({ start: drag.current.start, end: point(event) });
    }} onPointerUp={event => {
      if (drag.current?.pointer !== event.pointerId) return;
      setSelection({ start: drag.current.start, end: point(event) });
      drag.current = undefined;
    }} onPointerCancel={() => { drag.current = undefined; }}>
      <img src={preview} alt="Captured game window" draggable={false} />
      {area && <span className="warrant-capture-selection" aria-hidden="true"
        style={{ left: `${area.x * 100}%`, top: `${area.y * 100}%`, width: `${area.width * 100}%`, height: `${area.height * 100}%` }} />}
    </div>
    <div className="warrant-import">
      <button className="warrant-button warrant-primary" type="button" disabled={!valid || encoding} onClick={scan}>Scan selected panel</button>
      <button className="warrant-button" type="button" disabled={encoding} onClick={onCancel}>Cancel crop</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </section>;
}
