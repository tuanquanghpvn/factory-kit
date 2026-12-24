// What a routine needs that a repository may not have.
import path from 'node:path';
import { config, words } from '../lib/config.ts';
import { names, readText } from '../lib/files.ts';
import { inData, kit } from '../lib/kit.ts';
import { toolsConfigured } from '../lib/tools.ts';
import { linesOf } from '../lib/text.ts';
import type { Need, Routine } from './file.ts';

/** Fewer runs show no pattern. */
const RUNS = 10;
const NEEDS: Record<string, { has: () => boolean; else: string }> = {
  // Only a person can say it, so it is met once the line is gone from the repository's own copy.
  collect: { has: () => false, else: 'a collect command of this repository' },
  ci: { has: () => names(path.join(kit.repo, '.github', 'workflows')).some((n) => /\.ya?ml$/.test(n)), else: 'GitHub Actions workflows' },
  tests: { has: () => words(config.REQUIRED_FULL).includes('test') || config.GATE_CMD_TEST !== '', else: 'a test gate' },
  history: { has: () => linesOf(readText(inData('history', 'runs.jsonl')) ?? '').length >= RUNS, else: `at least ${RUNS} runs of the factory` },
  tools: { has: () => toolsConfigured(), else: 'read-only tools (factory tools)' },
};

/** Only the words above: not "constructor", which every object has. */
const needOf = (word: string): (typeof NEEDS)[string] | undefined => (Object.hasOwn(NEEDS, word) ? NEEDS[word] : undefined);
/** The needs that are not met. A word that this version does not know is one. */
export const unmet = (r: Pick<Routine, 'needs'>): Need[] =>
  r.needs.filter((n) => !needOf(n.word)?.has()).map((n) => ({ word: n.word, why: n.why || needOf(n.word)?.else || 'not known to this version of the factory' }));
export const needsText = (needs: readonly Need[]): string => needs.map((n) => `${n.word}: ${n.why}`).join('; ');
