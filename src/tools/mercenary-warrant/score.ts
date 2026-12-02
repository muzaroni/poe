import wasmUrl from './scorer/warrant_scorer.wasm?url';

export interface ScoreInput {
  build: string;
  level?: number;
  skills: { name: string; supports: { name: string; tier: number }[] }[];
}

interface ScoreResult {
  score: number;
  band: string;
  action: string;
  jackpot: boolean;
  estimate: boolean;
  breakdown: { label: string; points: number; detail: string }[];
}

interface ScorerExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  prepare(length: number): number;
  score_json(): bigint;
}

let scorer: Promise<ScorerExports> | undefined;

export async function scoreWarrant(input: ScoreInput): Promise<ScoreResult> {
  scorer ??= fetch(wasmUrl).then(async response => {
    if (!response.ok) throw new Error('Could not load warrant scorer.');
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
    return instance.exports as ScorerExports;
  }).catch(error => {
    scorer = undefined;
    throw error;
  });

  const { memory, prepare, score_json } = await scorer;
  const data = new TextEncoder().encode(JSON.stringify(input));
  const pointer = prepare(data.length);
  new Uint8Array(memory.buffer, pointer, data.length).set(data);
  const result = score_json();
  if (!result) throw new Error('Could not score warrant.');
  const start = Number(result & 0xffffffffn);
  const length = Number(result >> 32n);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(memory.buffer, start, length)));
}
