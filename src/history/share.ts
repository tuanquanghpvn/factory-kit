// factory history share: a copy of every repository's history to send or compare.
import fs from 'node:fs';
import path from 'node:path';
import { isFile, names, readText, utc, writeAtomic, writeJson } from '../lib/files.ts';
import { inKit, kitVersion } from '../lib/kit.ts';
import { run } from '../lib/proc.ts';
import { linesOf, scrubSecrets } from '../lib/text.ts';
import { hubHistories, jsonLines, scrubTexts } from './records.ts';

/** What people and agents wrote: not in a copy without texts. In a list, the texts of its items. */
const TEXTS = ['title', 'reason', 'feedback', 'question'];
const ITEM_TEXTS: Record<string, string[]> = {
  tests_may_change: ['reason'], tests_changed: ['reason'], findings: ['title', 'reason'], reviewers: ['reason'], tester: ['reason'], missing: ['what'],
};
const without = (record: object, keys: readonly string[]): object => Object.fromEntries(Object.entries(record).filter(([k]) => !keys.includes(k)));
const withoutTexts = (record: object): object => Object.fromEntries(Object.entries(without(record, TEXTS)).map(([k, v]: [string, unknown]) =>
  [k, k in ITEM_TEXTS && Array.isArray(v) ? v.map((item: object) => without(item, ITEM_TEXTS[k] ?? [])) : v]));

/** The repository's settings: which defaults did not fit. */
function copyConfig(from: string, to: string, withText: boolean): void {
  const text = readText(from);
  if (text === null) return;
  const settings = linesOf(text).filter((l) => /^[A-Z_][A-Z0-9_]*=/.test(l)).map((l) => (withText ? l : l.replace(/=.*$/, '')) + '\n').join('');
  writeAtomic(to, withText ? scrubSecrets(settings) : settings);
}
/** What this repository tells the agents instead of the kit, with the difference. */
function copyOverrides(from: string, to: string): void {
  for (const folder of ['prompts', 'settings', 'templates']) {
    for (const name of names(path.join(from, folder)).filter((n) => !n.startsWith('.') && isFile(path.join(from, folder, n)))) {
      const [file, original, copy] = [path.join(from, folder, name), inKit(folder, name), path.join(to, folder, name)];
      writeAtomic(copy, scrubSecrets(fs.readFileSync(file, 'utf8')));
      writeAtomic(`${copy}.diff`, isFile(original) ? scrubSecrets(run('diff', ['-u', original, file]).stdout)
        : '(no file of this name in the kit: added by this repo)\n');
    }
  }
}

/** Into the folder TO; how many repositories. */
export function share(to: string, withText: boolean): number {
  const version = kitVersion();
  const all = hubHistories().filter((h) => h.runs.length);
  for (const { repo, data, runs, outcomes } of all) {
    const folder = path.join(to, 'repos', repo);
    const lines = (records: readonly object[]): string => jsonLines(records.map((r) => scrubTexts(withText ? r : withoutTexts(r))));
    writeAtomic(path.join(folder, 'runs.jsonl'), lines(runs));
    writeAtomic(path.join(folder, 'outcomes.jsonl'), lines(outcomes));
    copyConfig(path.join(data, 'config.conf'), path.join(folder, 'config.conf'), withText);
    if (withText) copyOverrides(data, path.join(folder, 'overrides'));
    writeJson(path.join(folder, 'meta.json'), {
      repo, kit: version, shared_at: utc(), runs: runs.length, outcomes: outcomes.length, include_text: withText,
    });
  }
  return all.length;
}
