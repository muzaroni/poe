import { useEffect, useState } from 'react';
import { scoreWarrant, type ScoreInput } from './score';

const verdicts: Record<string, string> = {
  skip: 'Skip this warrant',
  common: 'Common warrant',
  check: 'Worth price-checking',
  good: 'Take this warrant',
  'very-valuable': 'Take this warrant',
  'jackpot-band': 'Jackpot candidate',
};

export default function WarrantScore({ input, provisional }: { input: ScoreInput; provisional: boolean }) {
  const [outcome, setOutcome] = useState<{ input: ScoreInput; result?: Awaited<ReturnType<typeof scoreWarrant>> }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    scoreWarrant(input).then(
      result => { if (active) setOutcome({ input, result }); },
      () => { if (active) setOutcome({ input }); },
    );
    return () => { active = false; };
  }, [input, retry]);

  if (outcome?.input !== input) return <p className="warrant-score" role="status">Scoring warrant…</p>;
  const result = outcome.result;
  if (!result) return <div className="warrant-score">
    <p>Warrant score unavailable.</p>
    <button type="button" className="warrant-edit" onClick={() => {
      setOutcome(undefined);
      setRetry(count => count + 1);
    }}>Retry</button>
  </div>;
  if (result.band === 'unsupported') return <p className="warrant-score">{result.action}</p>;
  const verdict = result.estimate ? 'Estimated warrant score'
    : result.jackpot ? 'Jackpot warrant' : verdicts[result.band] ?? result.band;
  const tone = result.estimate ? (result.band === 'check' ? 'check' : 'estimate')
    : result.jackpot || ['good', 'very-valuable', 'jackpot-band'].includes(result.band)
    ? 'take' : result.band === 'skip' ? 'skip' : 'check';
  return <section className="warrant-score" data-tone={tone} aria-label="Warrant resale score">
    <div className="warrant-score-heading">
      <div>
        <h3><span aria-hidden="true">{tone === 'take' ? '✓' : tone === 'skip' ? '×' : '!'}</span> {verdict}</h3>
        <p>{result.action}</p>
        {result.estimate && <p>This build uses a general estimate based on support tiers and trade demand.</p>}
      </div>
      <p className="warrant-score-number"><strong>{Math.round(result.score)}</strong> / 100</p>
    </div>
    <div className="warrant-score-track" aria-hidden="true">
      <div style={{ width: `${result.score}%` }} />
    </div>
    {provisional && <p className="warrant-score-note">Provisional score. Edit the warrant text to correct missing or inferred supports.</p>}
    {result.breakdown.length > 0 && <details>
      <summary>Score breakdown</summary>
      <ul>
        {result.breakdown.map(({ label, points, detail }, index) => <li key={`${index}-${label}`}>
          <div><strong>{label}</strong>{detail && <p>{detail}</p>}</div>
          <span>{points > 0 ? '+' : ''}{Number(points.toFixed(1))}</span>
        </li>)}
      </ul>
    </details>}
  </section>;
}
