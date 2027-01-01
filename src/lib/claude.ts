// One Claude session outside a run: its transcript and its result.
import fs from 'node:fs';
import { gzipSync } from 'node:zlib';
import { config } from './config.ts';
import { parseJson, readJsonLines, remove } from './files.ts';
import { limitedCommand } from './proc.ts';
import { runLong } from './stop.ts';

export interface ClaudeResult { type: 'result'; subtype?: string; result?: string | null; is_error?: boolean; total_cost_usd?: number; num_turns?: number }
const isResult = (v: unknown): v is ClaudeResult => typeof v === 'object' && v !== null && 'type' in v && v.type === 'result';

export interface Session {
  args: readonly string[]; cwd: string; env: Record<string, string | undefined>;
  prompt: string;     // a file
  stream: string;     // where its events go; kept as STREAM.gz
  out: string;        // its last event, with OUT.err
  seconds?: number;   // it is stopped after them (exit code 124)
  clean?: (text: string) => string;   // what is kept of it on disk goes through this, and so does its reply
}
/** Each text in a JSON value through CLEAN, so that the value stays JSON. */
export function cleanTexts<T>(value: T, clean: (text: string) => string): T {
  if (typeof value === 'string') return clean(value) as T;
  if (Array.isArray(value)) return value.map((v: unknown) => cleanTexts(v, clean)) as T;
  // A number that CLEAN takes out as a whole, such as a PIN.
  if (typeof value === 'number') { const said = clean(String(value)); return (/^\[\w+\]$/.test(said) ? said : value) as T; }
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [clean(k), cleanTexts(v as unknown, clean)])) as T;
}
function cleanFile(file: string, clean: (text: string) => string): void {
  const text = (fs.readFileSync(file, 'utf8')).split('\n').map((l) => {
    const event = parseJson(l);
    return event === null ? clean(l) : JSON.stringify(cleanTexts(event, clean));
  }).join('\n');
  fs.writeFileSync(file, text);
}
/** Its reply counts, not its exit code. */
export async function session(s: Session): Promise<{ code: number; result: ClaudeResult | undefined }> {
  const [command, args] = s.seconds === undefined ? [config.CLAUDE_BIN, s.args]
    : limitedCommand(s.seconds, `${s.out}.status`, [config.CLAUDE_BIN, ...s.args]);
  const code = await runLong(command, args, { cwd: s.cwd, stdin: s.prompt, stdout: s.stream, stderr: `${s.out}.err`, env: s.env });
  if (s.clean) for (const f of [s.stream, `${s.out}.err`]) cleanFile(f, s.clean);
  const result = readJsonLines(s.stream).filter(isResult).at(-1);
  fs.writeFileSync(s.out, result ? JSON.stringify(result) + '\n' : '');
  fs.writeFileSync(`${s.stream}.gz`, gzipSync(fs.readFileSync(s.stream)));
  remove(s.stream);
  return { code, result };
}
