import { useEffect, useMemo, useRef, useState } from 'react';
import { compatibleSupports, readWarrant, suggestedWarrantFilters, warrantTradeUrl, warrantTypes } from './warrant';
import WarrantScore from './WarrantScore';
import examplePanel from './example-panel.png?url';
import CaptureCrop from './CaptureCrop';
import { captureGameFrame, connectGameWindow, cropGameFrame, disconnectGameWindow, savedArea, type SavedCrop } from './game-capture';

import iconData from './icon-data.json';

const icons: Record<string, string> = iconData.icons;
const maxSkills = 5;

function WarrantIcon({ id, fallback }: { id: string; fallback: string }) {
  const [failed, setFailed] = useState(false);
  return icons[id] && !failed
    ? <img src={iconData.base + icons[id]} alt="" width={36} height={36} onError={() => setFailed(true)} />
    : <span className="warrant-icon-fallback" aria-hidden="true">{fallback}</span>;
}

export default function WarrantSearch({ leagues }: { leagues: string[] }) {
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const textInput = useRef<HTMLTextAreaElement>(null);
  const screenshotInput = useRef<HTMLInputElement>(null);
  const actions = useRef<HTMLDetailsElement>(null);
  const [league, setLeague] = useState(leagues[0]);
  const [buildOverride, setBuildOverride] = useState('');
  const [filters, setFilters] = useState<Partial<Record<number, string[]>>>();
  const [suggestMoreSkills, setSuggestMoreSkills] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [canCapture, setCanCapture] = useState(false);
  const [connected, setConnected] = useState(false);
  const [capture, setCapture] = useState<{ frame: HTMLCanvasElement; video: HTMLVideoElement }>();
  const gameVideo = useRef<HTMLVideoElement | undefined>(undefined);
  const savedCrop = useRef<SavedCrop | undefined>(undefined);
  const mounted = useRef(false);
  const [message, setMessage] = useState('');
  const [screenshot, setScreenshot] = useState<File>();
  const [unresolvedSlots, setUnresolvedSlots] = useState<Record<string, number>>({});
  const [inferredSupports, setInferredSupports] = useState<Record<string, string[]>>({});
  const [preview, setPreview] = useState('');
  const parsed = useMemo(() => readWarrant(text), [text]);
  const build = buildOverride || parsed.build?.id || '';
  const buildLabel = warrantTypes.find(type => type.id === build)?.label;
  const scoreInput = useMemo(() => buildLabel && parsed.groups.length ? {
    build: buildLabel,
    level: parsed.level ? Number(parsed.level) : undefined,
    skills: parsed.groups.map(group => ({
      name: group.text,
      supports: group.supports.flatMap(support => {
        const match = support.text.match(/^(.*?) \(Tier ([123])\)$/);
        return match ? [{ name: match[1], tier: Number(match[2]) }] : [];
      }),
    })),
  } : undefined, [buildLabel, parsed]);
  const suggested = useMemo(() => suggestedWarrantFilters(buildLabel, parsed.groups,
    screenshot ? inferredSupports : {}, suggestMoreSkills ? maxSkills : 1),
  [buildLabel, parsed.groups, screenshot, inferredSupports, suggestMoreSkills]);
  const selected: Partial<Record<number, string[]>> = filters ??
    Object.fromEntries(suggested.map(({ index, supportIds }) => [index, supportIds]));
  const selectedIndices = filters ? Object.keys(filters).map(Number) : suggested.map(({ index }) => index);
  const selection = selectedIndices.flatMap(index => {
    const skill = parsed.groups[index];
    const supportIds = selected[index];
    if (!skill || !supportIds) return [];
    const options = screenshot ? compatibleSupports(skill.text) : [];
    const extras = options.filter(option => supportIds.includes(option.id) && !skill.supports.some(support => support.id === option.id));
    return [{ skill: { ...skill, supports: [...skill.supports, ...extras] }, supportIds }];
  });
  const selectedSupports = selection.reduce((count, group) => count + group.supportIds.length, 0);
  const url = league.trim() && build && selection.length && !scanning ? warrantTradeUrl(league, build, selection, parsed.level) : '';

  function updateText(value: string) {
    setText(value);
    setFilters(undefined);
  }

  function toggleSkill(index: number) {
    const next = { ...selected };
    if (next[index]) delete next[index];
    else next[index] = [];
    setFilters(next);
  }

  function toggleSupport(index: number, id: string) {
    const current = selected[index] ?? [];
    const updated = current.includes(id) ? current.filter(value => value !== id) : [...current, id];
    setFilters({ ...selected, [index]: updated });
  }

  async function readImage(file: File) {
    if (scanning) return;
    setCapture(undefined);
    setScanning(true);
    setMessage('Reading screenshot…');
    try {
      const { scanWarrantScreenshot } = await import('./screenshot');
      const { text: value, unresolvedBySkill, inferredBySkill } = await scanWarrantScreenshot(file);
      if (value) {
        setBuildOverride('');
        setScreenshot(file);
        setUnresolvedSlots(unresolvedBySkill);
        setInferredSupports(inferredBySkill);
        setEditing(false);
        updateText(value);
        setMessage(Object.keys(unresolvedBySkill).length
          ? ''
          : Object.keys(inferredBySkill).length
            ? 'Verify the tiers on supports marked ? because they share artwork.'
            : 'Review the scanned skills and supports against the screenshot.');
      } else {
        setMessage('No skills recognized. Try cropping around the whole mercenary panel, including the header and skill rows.');
      }
    } catch {
      setMessage('Could not read this image. Try another image or paste the copied warrant.');
    } finally {
      setScanning(false);
    }
  }

  function disconnectWindow(message: string) {
    const video = gameVideo.current;
    gameVideo.current = undefined;
    if (video) disconnectGameWindow(video);
    setConnected(false);
    setCapture(undefined);
    setMessage(message);
  }

  async function captureWindow(recalibrate = false) {
    setScanning(true);
    setCapture(undefined);
    let video = gameVideo.current;
    const connecting = !video;
    setMessage(connecting ? 'Choose your game window with the mercenary panel open.' : 'Capturing game window…');
    try {
      if (!video) {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
        if (!mounted.current) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        video = document.createElement('video');
        const openedVideo = video;
        gameVideo.current = openedVideo;
        stream.getVideoTracks()[0]?.addEventListener('ended', () => {
          if (gameVideo.current === openedVideo) disconnectWindow('Game window disconnected. Select it again to scan.');
        }, { once: true });
        await connectGameWindow(openedVideo, stream);
        if (gameVideo.current !== openedVideo) return;
        setConnected(true);
      }
      const frame = captureGameFrame(video);
      const area = savedArea(savedCrop.current, frame);
      if (area && !recalibrate) {
        const file = await cropGameFrame(frame, area);
        if (gameVideo.current === video) await readImage(file);
      } else {
        setCapture({ frame, video });
        setMessage(!area && savedCrop.current ? 'Capture size changed. Select the mercenary panel again.' : '');
      }
    } catch (error) {
      const message = error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'Window capture was canceled or declined. You can also paste or upload a screenshot.'
        : 'Could not capture the game window. Make sure it is open and try again.';
      if (connecting) disconnectWindow(message);
      else setMessage(message);
    } finally {
      setScanning(false);
    }
  }

  useEffect(() => {
    mounted.current = true;
    setCanCapture(typeof navigator.mediaDevices?.getDisplayMedia === 'function');
    return () => {
      mounted.current = false;
      if (gameVideo.current) disconnectGameWindow(gameVideo.current);
      gameVideo.current = undefined;
    };
  }, []);

  function importText(value: string) {
    setCapture(undefined);
    setBuildOverride('');
    setScreenshot(undefined);
    updateText(value);
    setMessage('');
    setEditing(false);
  }

  useEffect(() => {
    if (!screenshot) {
      setPreview('');
      return;
    }
    const url = URL.createObjectURL(screenshot);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [screenshot]);

  function showEditor() {
    setEditing(true);
    requestAnimationFrame(() => textInput.current?.focus());
  }

  async function pasteWarrant() {
    try {
      const value = await navigator.clipboard.readText();
      if (value.trim()) {
        importText(value);
        return;
      }
    } catch {
      // Clipboard access can require permission. The editor also accepts Ctrl+V.
    }
    showEditor();
  }

  useEffect(() => {
    function paste(event: ClipboardEvent) {
      if (event.defaultPrevented || scanning) return;
      const clipboard = event.clipboardData;
      const image = Array.from(clipboard?.files ?? []).find(file => file.type.startsWith('image/'));
      if (image) {
        event.preventDefault();
        void readImage(image);
        return;
      }
      const value = clipboard?.getData('text/plain');
      if (!value?.trim()) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.matches('input, textarea') || target.isContentEditable)) return;
      event.preventDefault();
      importText(value);
    }
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, [scanning]);

  const supportCount = parsed.groups.reduce((count, group) => count + group.supports.length, 0);
  const reviewCount = screenshot ? Object.values(unresolvedSlots).reduce((count, slots) => count + slots, 0) : 0;

  function runAction(action: () => void) {
    if (actions.current) {
      actions.current.open = false;
      actions.current.querySelector('summary')?.focus();
    }
    action();
  }

  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      const menu = actions.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, []);

  return (
    <section className="warrant-search">
      <header className="warrant-heading">
        <h1>Mercenary <span>Warrant Search</span></h1>
        <label className="warrant-league">
          League
          <select value={league} onChange={event => setLeague(event.target.value)}>
            {leagues.map(option => <option key={option} value={option}>{option}</option>)}
          </select>
        </label>
      </header>

      <details className="warrant-help" open={!text.trim() && !scanning && !capture && !connected}>
        <summary>How to scan a mercenary</summary>
        <div className="warrant-help-body">
          <div className="warrant-help-options">
            <section>
              <h2>Capture the game window</h2>
              <ol>
                <li>Open the mercenary panel in PoE. Keep the nameplate and all skill rows visible.</li>
                <li>Click <strong>Capture game window</strong> and choose Path of Exile in the browser picker. If the window is missing, try Windowed Fullscreen.</li>
                <li>Drag around the whole panel and click <strong>Scan selected panel</strong>. Use <strong>Scan next</strong> to reuse that crop.</li>
              </ol>
            </section>
            <section>
              <h2>Use a screenshot</h2>
              <ol>
                <li>On Windows, press <kbd>Win</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd> and drag around the panel from the nameplate through the last skill row.</li>
                <li>Return here and press <kbd>Ctrl</kbd> + <kbd>V</kbd>. For an image file, choose <strong>More actions → Upload screenshot</strong>.</li>
              </ol>
              <p>You can also hover a warrant in game, press <kbd>Ctrl</kbd> + <kbd>C</kbd>, then paste the copied text here.</p>
            </section>
          </div>
          <figure className="warrant-help-example">
            <a href={examplePanel} target="_blank" rel="noopener noreferrer">
              <img src={examplePanel} alt="Example crop of Ryxelle’s mercenary panel from the nameplate through the last skill and its support icons" width={789} height={1055} loading="lazy" />
              View full-size example ↗
            </a>
            <figcaption>Select everything inside the outline.</figcaption>
          </figure>
        </div>
      </details>

      <div className="warrant-import warrant-toolbar">
        {canCapture && <button className={`warrant-button ${connected ? 'warrant-primary' : 'warrant-capture-button'}`} type="button"
          disabled={scanning || !!capture} onClick={() => void captureWindow()}>
          {connected ? 'Scan next' : 'Capture game window'}
        </button>}
        {!connected && <button className="warrant-button warrant-primary" type="button" disabled={scanning} onClick={() => void pasteWarrant()}>
          Paste warrant
        </button>}
        <details ref={actions} className="warrant-actions" onKeyDown={event => {
          if (event.key === 'Escape' && event.currentTarget.open) {
            event.currentTarget.open = false;
            event.currentTarget.querySelector('summary')?.focus();
          }
        }}>
          <summary className="warrant-button">More actions <span aria-hidden="true">▾</span></summary>
          <div className="warrant-action-list">
            {connected && <button type="button" disabled={scanning} onClick={() => runAction(() => void pasteWarrant())}>Paste warrant</button>}
            <button type="button" disabled={scanning} onClick={() => runAction(() => screenshotInput.current?.click())}>Upload screenshot</button>
            <button type="button" aria-expanded={editing} disabled={scanning} onClick={() => runAction(() => editing ? setEditing(false) : showEditor())}>
              {editing ? 'Hide warrant text' : text ? 'Edit warrant text' : 'Enter warrant text'}
            </button>
            {connected && <div className="warrant-connection-actions">
              <button type="button" disabled={scanning || !!capture} onClick={() => runAction(() => void captureWindow(true))}>Recalibrate crop</button>
              <button type="button" className="warrant-disconnect" onClick={() => runAction(() => disconnectWindow('Game window disconnected.'))}>Disconnect</button>
            </div>}
          </div>
        </details>
        <input ref={screenshotInput} type="file" accept="image/*" hidden disabled={scanning} aria-label="Upload screenshot" onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void readImage(file);
        }} />
      </div>
      <p className="warrant-message" role="status">{message}</p>
      <p className="warrant-message warrant-review-message" role="status">{!scanning && reviewCount > 0
        ? `${reviewCount} support ${reviewCount === 1 ? 'slot needs' : 'slots need'} manual review. Look for the ? beside the skill.`
        : ''}</p>
      {connected && <p className="warrant-message">Game window connected. Sharing stays on until you disconnect.</p>}
      {capture && <CaptureCrop frame={capture.frame} initialArea={savedArea(savedCrop.current, capture.frame)}
        onCancel={() => setCapture(undefined)} onScan={(file, area) => {
        if (gameVideo.current !== capture.video) return;
        savedCrop.current = { area, width: capture.frame.width, height: capture.frame.height };
        void readImage(file);
      }} />}
      {editing && <label className="warrant-editor">
        Warrant text
        <textarea ref={textInput} rows={7} value={text} disabled={scanning} onChange={event => {
          if (/^Item Class:/i.test(event.target.value)) setScreenshot(undefined);
          updateText(event.target.value);
          setMessage('');
        }} placeholder="Paste copied warrant text here" />
      </label>}

      {text.trim() && <>
        <div className="warrant-summary">
          <div>
            <h2>{parsed.name || buildLabel || 'Imported warrant'}</h2>
            <p>{[parsed.name && buildLabel, parsed.level && `Level ${parsed.level}`, `${parsed.groups.length} skills`, `${supportCount} supports`].filter(Boolean).join(' · ')}</p>
          </div>
          <label className="warrant-build">
            Mercenary build
            <select value={buildOverride} onChange={event => setBuildOverride(event.target.value)}>
              <option value="">{parsed.build ? `Detected: ${parsed.build.label}` : 'Choose a build'}</option>
              {warrantTypes.map(type => <option key={type.id} value={type.id}>{type.label}</option>)}
            </select>
          </label>
        </div>

        {scoreInput && !scanning && <WarrantScore input={scoreInput} provisional={
          parsed.unresolved.length > 0 || !!screenshot &&
          (Object.keys(unresolvedSlots).length > 0 || Object.keys(inferredSupports).length > 0)
        } />}
        {parsed.groups.length ? <>
          <div className="warrant-trade">
            <div>
              <p><strong>{selection.length} of {maxSkills} skills selected</strong> · {selectedSupports} linked {selectedSupports === 1 ? 'support' : 'supports'}</p>
              <p>{selection.length > 1 ? 'Sign in to PoE Trade for multi-skill searches, then activate Live Search.' : 'Click skills and support icons to add filters. Activate Live Search on PoE Trade.'}</p>
              <label className="warrant-suggest-more">
                <input type="checkbox" checked={suggestMoreSkills} onChange={event => {
                  setSuggestMoreSkills(event.target.checked);
                  setFilters(undefined);
                }} />
                Suggest up to five skills
              </label>
              {filters && <button type="button" className="warrant-edit" onClick={() => setFilters(undefined)}>Restore suggested filters</button>}
            </div>
            {url && <a className="warrant-button warrant-primary" href={url} target="_blank" rel="noopener noreferrer">Open PoE Trade <span aria-hidden="true">↗</span></a>}
          </div>
          <div className="warrant-skills" role="group" aria-label="Required skill and linked supports">
            {parsed.groups.map((group, index) => {
              const included = selected[index];
              const atLimit = !included && selection.length >= maxSkills;
              return <fieldset className="warrant-skill" data-selected={Boolean(included)} key={`${index}-${group.id}`}>
                <legend className="warrant-sr-only">{group.text}</legend>
                <button type="button" className="warrant-skill-title" disabled={atLimit} aria-pressed={Boolean(included)} onClick={() => toggleSkill(index)}>
                  <span className="warrant-gem"><WarrantIcon id={group.id} fallback={group.text.slice(0, 2)} /></span>
                  <span>{group.text}</span>
                  {included && <span className="warrant-check" aria-hidden="true">✓</span>}
                </button>
                <div className="warrant-supports">
                  {[...group.supports, ...(screenshot ? compatibleSupports(group.text).filter(support =>
                    included?.includes(support.id) && !group.supports.some(existing => existing.id === support.id),
                  ) : [])].map(support => {
                    const [, name, tier] = support.text.match(/^(.*?) \(Tier ([123])\)$/) ?? ['', support.text, ''];
                    const enabled = included?.includes(support.id) ?? false;
                    const inferred = screenshot && inferredSupports[group.text]?.includes(support.text);
                    return <button type="button" key={support.id} className="warrant-gem warrant-support"
                      aria-label={inferred ? `${support.text}, inferred from shared artwork` : support.text}
                      aria-pressed={enabled} disabled={atLimit}
                      onClick={() => toggleSupport(index, support.id)}>
                      <WarrantIcon id={support.id} fallback={name.slice(0, 2)} />
                      {(enabled || inferred) && <span className="warrant-gem-check" aria-hidden="true">{enabled ? '✓' : '?'}</span>}
                      {tier && <small aria-hidden="true">{['I', 'II', 'III'][Number(tier) - 1]}</small>}
                      <span className="warrant-tooltip" aria-hidden="true">{support.text}{inferred && ' · Verify tier; shared artwork'}</span>
                    </button>;
                  })}
                  {screenshot && (() => {
                    const options = compatibleSupports(group.text).filter(support =>
                      !included?.includes(support.id) && !group.supports.some(existing => existing.id === support.id),
                    );
                    const action = unresolvedSlots[group.text] ? 'Review support slots' : 'Add support';
                    return options.length > 0 && <label className="warrant-gem warrant-add-support"
                      data-review={!!unresolvedSlots[group.text]} title={action}>
                      <span aria-hidden="true">{unresolvedSlots[group.text] ? '?' : '+'}</span>
                      <select aria-label={`${action} for ${group.text}`} value="" disabled={atLimit}
                        onChange={event => toggleSupport(index, event.target.value)}>
                        <option value="" disabled>{action}</option>
                        {options.map(support => <option key={support.id} value={support.id}>{support.text}</option>)}
                      </select>
                    </label>;
                  })()}
                </div>
              </fieldset>;
            })}
          </div>
          {preview && <details className="warrant-unmatched">
            <summary>View source screenshot</summary>
            <img src={preview} alt="Imported mercenary panel" style={{ maxWidth: '100%', height: 'auto' }} />
          </details>}
        </> : <p className="warrant-message">No trade skill recognized. Check the skill names in the warrant text.</p>}
        {parsed.unresolved.length > 0 && <details className="warrant-unmatched">
          <summary>{parsed.unresolved.length} unmatched {parsed.unresolved.length === 1 ? 'line' : 'lines'}</summary>
          <ul>{parsed.unresolved.map(line => <li key={line}>{line}</li>)}</ul>
        </details>}
      </>}
    </section>
  );
}
