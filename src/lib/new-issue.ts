// What factory-feature, factory-bug and factory-goal share: their options, and the way from texts to an issue.
import path from 'node:path';
import fs from 'node:fs';
import { config } from './config.ts';
import { tempDir, utc } from './files.ts';
import { die, err, exit, out, say } from './io.ts';
import { addTestChanges, checkTestChange, createIssue, existingFile, finishIssueBody, refuseMarkers, testChangesBlock,
  type TestChange } from './issues.ts';
import type { Kind } from './kinds.ts';
import { BLOCK, defaultBaseBranch, enterRepo, kit, repoProblem, requireSetup } from './kit.ts';
import { oneLine } from './text.ts';

/** The options with a value and the switches that all of them have. */
const SHARED = ['--title', '--done-when', '--overview', '--gate', '--base'] as const;
const SWITCHES = ['--hold', '--dry-run'] as const;
type Shared = (typeof SHARED)[number];

export interface Options<Name extends string> {
  /** '' when it was not given; the last one of several. */
  value(name: Name | Shared): string;
  all(name: Name): string[];
  on(name: string): boolean;
  testChanges: string[];   // as given: PATH: REASON
}
/** Reads the command line. NAMES and FLAGS are those of this command alone. */
export function readOptions<Name extends string>(args: readonly string[], names: readonly Name[], flags: readonly string[], help: string): Options<Name> {
  const rest = [...args];
  const values = new Map<string, string[]>();
  const on = new Set<string>();
  const testChanges: string[] = [];
  const known: readonly string[] = [...names, ...SHARED];
  const switches: readonly string[] = [...flags, ...SWITCHES];
  for (let option = rest.shift(); option !== undefined; option = rest.shift()) {
    if (option === '-h' || option === '--help') { out(help); exit(0); }
    if (switches.includes(option)) { on.add(option); continue; }
    if (option !== '--test-change' && !known.includes(option)) die(`unknown argument: ${option} (see --help)`);
    const value = rest.shift() || die(`${option} needs a value`);
    if (option === '--overview') refuseMarkers('overview', value);
    if (option === '--test-change') testChanges.push(oneLine(value));
    else values.set(option, [...values.get(option) ?? [], value]);
  }
  return { value: (name) => values.get(name)?.at(-1) ?? '', all: (name) => values.get(name) ?? [], on: (name) => on.has(name), testChanges };
}
export function gateLevel(options: Options<never>): string {
  const gate = options.value('--gate') || 'full';
  return gate === 'fast' || gate === 'full' ? gate : die('--gate must be fast or full');
}

/** These files, as named where the command was started (so a spec in a linked worktree works too), then
 *  goes to the served repository: git and gh must act on that one. */
export function enterRepoWith(files: readonly string[]): string[] {
  const problem = repoProblem();
  if (problem) die(problem);
  requireSetup();
  const found = files.map((f) => existingFile(f, kit.repo));
  enterRepo();
  return found;
}

/** What the issue says about its base branch and about the existing tests that may change. */
export interface Terms { base: string; tests: TestChange[] }
export function termsOf(options: Options<never>): Terms {
  const base = options.value('--base') || config.BASE_BRANCH || defaultBaseBranch();
  return { base, tests: options.testChanges.map((t) => checkTestChange(t, base)) };
}

export function handoffBlock(fields: Record<string, string>): string {
  const all = { ...fields, content_sha256: 'PENDING', created_at: utc() };
  return [BLOCK.handoff[0], '```yaml', ...Object.entries(all).map(([k, v]) => `${k}: ${v}`), '```', BLOCK.handoff[1]].join('\n');
}
/** The part for people is outside the markers and the hash; its text is printed as written. */
export const overviewSection = (options: Options<never>): string => {
  const text = options.value('--overview').replace(/\n+$/, '');
  return text && `## Overview\n\n${text}`;
};

/** Adds what the template had no place for and the hash, then creates the issue, or prints it. */
export function publish(kind: Kind, options: Options<never>, title: string, filled: string, terms: Terms, more = ''): void {
  // Hashed is exactly what the runner will extract, so the two can never disagree.
  const body = finishIssueBody(addTestChanges(filled, testChangesBlock(terms.tests)) + more, kind);
  if (options.on('--dry-run')) {
    out(body);
    err(`\n[factory] dry run: title "${title}", ${Buffer.byteLength(body)} bytes, not created\n`);
    return;
  }
  const file = path.join(tempDir(`factory-${kind}`), 'body.md');
  fs.writeFileSync(file, body);
  say(createIssue(title, file, kind, options.on('--hold')));
}
