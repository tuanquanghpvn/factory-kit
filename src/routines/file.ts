// A routine as it is written: a Markdown file with front matter, in the kit's routines/ or in the
// repository's .factory/routines/, whose file of the same name wins.
import path from 'node:path';
import { names, readText } from '../lib/files.ts';
import { inKit, kit } from '../lib/kit.ts';
import { chomp, linesOf, sha256, shorten } from '../lib/text.ts';
import { parseSchedule, type Schedule } from './schedule.ts';

export const REPO_DIR = '.factory/routines';
export const KINDS = ['bug', 'feature'] as const;
export type ProposalKind = (typeof KINDS)[number];
export type Source = 'kit' | 'repository';
export interface Need { word: string; why: string }

export interface Routine {
  name: string; source: Source; file: string;
  text: string; sha: string;    // the whole file, as read once: what is shown is what runs
  schedule: Schedule; when: string;
  collect: string; maxOpen: number; maxCost: number; kind: ProposalKind;
  needs: Need[];
  security: boolean;   // what it finds never goes to a public issue
  tools: boolean;      // its session gets the read-only tools granted for the repository
  outside: boolean;    // outsiders write what it reads: it never starts work by itself
  setup: boolean;      // the dependencies are installed before collect
  goal: string; summary: string;
}

export const validName = (name: string): boolean => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) && name.length <= 60;

interface FrontMatter { values: Map<string, string>; needs: Need[]; body: string }
/** The small part of YAML that a routine needs: KEY: VALUE, KEY: | with indented lines below, and needs:
 *  with a list of "- word: why". A text when it is not that. */
function readFrontMatter(text: string): FrontMatter | string {
  const lines = linesOf(text.replaceAll('\r', ''));
  const end = lines.indexOf('---', 1);
  if (lines[0] !== '---' || end < 0) return 'it does not start with front matter between two --- lines';
  const values = new Map<string, string>();
  const needs: Need[] = [];
  for (let i = 1; i < end; i++) {
    const line = lines[i]!;
    if (!line.trim() || line.startsWith('#')) continue;
    const [, key, raw = ''] = /^([a-z_]+):(?:\s+(.*))?$/.exec(line) ?? [];
    if (key === undefined) return `line ${i + 1} is not "key: value": ${line}`;
    if (values.has(key)) return `${key} is there twice`;
    const below: string[] = [];
    while (i + 1 < end && (/^\s/.test(lines[i + 1]!) || (raw.trim() === '|' && !lines[i + 1]))) below.push(lines[++i]!);
    const value = raw.trim();
    if (key === 'needs') {
      if (value) return 'needs is a list: a line "  - word: why" for each';
      for (const l of below) {
        const [, word, why = ''] = /^\s+- ([a-z-]+)(?::\s*(.*))?$/.exec(l) ?? [];
        if (word === undefined) return `needs has a line that is not "- word: why": ${l.trim()}`;
        needs.push({ word, why });
      }
      values.set(key, '');
    } else if (value === '|') {
      const indent = /^\s*/.exec(below.find((l) => l.trim()) ?? '')![0].length;
      values.set(key, chomp(below.map((l) => l.slice(indent)).join('\n')));
    } else {
      if (below.length) return `${key} has lines below it: start them with "${key}: |"`;
      values.set(key, value.replace(/^(["'])(.*)\1$/, '$2'));
    }
  }
  return { values, needs, body: lines.slice(end + 1).join('\n').trim() };
}

const KEYS = ['schedule', 'collect', 'max_open_issues', 'max_cost', 'kind', 'needs', 'security', 'tools', 'outside', 'setup'];
/** The routine, or what is wrong with its text. */
export function parseRoutine(name: string, source: Source, file: string, text: string): Routine | string {
  const read = readFrontMatter(text);
  if (typeof read === 'string') return read;
  const { values, needs, body } = read;
  if (values.has('mode')) return 'mode is no key of a routine: whether it builds without asking is chosen on each machine (factory routines on NAME --auto)';
  const unknown = [...values.keys()].find((k) => !KEYS.includes(k));
  if (unknown) return `unknown key: ${unknown} (known: ${KEYS.join(', ')})`;
  const when = values.get('schedule') ?? '';
  const schedule = parseSchedule(when);
  if (!schedule) return `schedule '${when}' is not hourly, daily [HOUR], weekly [WEEKDAY] [HOUR] or monthly [WEEKDAY] [HOUR]`;
  const collect = values.get('collect') ?? '';
  if (!collect.trim()) return 'collect is missing: the command whose output is the evidence';
  const kind = KINDS.find((k) => k === values.get('kind'));
  if (!kind) return `kind must be ${KINDS.join(', ')}`;
  const maxOpen = values.get('max_open_issues') ?? '3';
  if (!/^[1-9][0-9]?$/.test(maxOpen)) return 'max_open_issues must be a whole number from 1 to 99';
  const maxCost = values.get('max_cost') ?? '1';
  if (!/^[0-9]+(\.[0-9]+)?$/.test(maxCost) || Number(maxCost) <= 0) return 'max_cost must be an amount in US dollars, such as 1.50';
  const flags = ['security', 'tools', 'outside', 'setup'] as const;
  const odd = flags.find((f) => !['true', 'false', undefined].includes(values.get(f)));
  if (odd) return `${odd} must be true or false`;
  if (!body) return 'the goal is missing: say below the front matter, in plain words, what to look for and what to propose';
  const on = (f: (typeof flags)[number]): boolean => values.get(f) === 'true';
  return {
    name, source, file, text, sha: sha256(text), schedule, when, collect, maxOpen: Number(maxOpen), maxCost: Number(maxCost), kind, needs,
    security: on('security'), tools: on('tools'), outside: on('outside'), setup: on('setup'), goal: body, summary: shorten(body.split('\n\n')[0]!.replace(/\s+/g, ' '), 160),
  };
}

const kitFileOf = (name: string): string => inKit('routines', `${name}.md`);
export const repoFileOf = (name: string): string => path.join(kit.repo, REPO_DIR, `${name}.md`);
export interface Found { source: Source; file: string; routine: Routine | null; problem: string }
/** The text that counts for a name; null when there is none. */
export function findRoutine(name: string): Found | null {
  if (!validName(name)) return null;
  for (const [source, file] of [['repository', repoFileOf(name)], ['kit', kitFileOf(name)]] as const) {
    const text = readText(file);
    if (text === null) continue;
    const read = parseRoutine(name, source, file, text);
    return typeof read === 'string' ? { source, file, routine: null, problem: read } : { source, file, routine: read, problem: '' };
  }
  return null;
}
const namesIn = (dir: string): string[] => names(dir).filter((n) => n.endsWith('.md')).map((n) => n.slice(0, -3)).filter(validName);
export const templateNames = (): string[] => namesIn(inKit('routines'));
export const routineNames = (): string[] => [...new Set([...templateNames(), ...namesIn(path.join(kit.repo, REPO_DIR))])].sort();
