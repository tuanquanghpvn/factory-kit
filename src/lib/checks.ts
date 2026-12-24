// What decides whether a change passes: lint, type and test configuration, and the parts of
// package.json, pyproject.toml and Cargo.toml that do the same. An agent may not change it on its
// own, or it could pass by checking less.
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { config, globOfAny, isTestFile } from './config.ts';
import { parseJson, remove, tempDir } from './files.ts';
import { git, gitOk, limitedCommand, run, start, type StartOptions } from './proc.ts';
import { sameName } from './same-name.ts';

/** It configures the checks (CHECK_GLOBS). */
export const isCheckFile = (file: string): boolean => globOfAny(file, config.CHECK_GLOBS) !== null;
/** A file of which only a part decides the checks. */
export const isManifest = (file: string): boolean => ['package.json', 'pyproject.toml', 'Cargo.toml'].some((name) => sameName(name) === sameName(path.basename(file)));

type Json = Record<string, unknown>;
/** What changed in that part, on one line; '' when nothing did. */
export function manifestChanged(name: string, before: string, after: string): string {
  if (name === 'package.json') {
    const [o, n] = [parseJson<Json>(before), parseJson<Json>(after)];
    if (!o || !n) return 'not readable as JSON';
    const scripts = (p: Json): Json => (p['scripts'] ?? {}) as Json;
    const [os, ns] = [scripts(o), scripts(n)];
    // The scripts that the gates run count also when they are new: they replace the gates' own choice.
    const gates = ['typecheck', 'lint', 'test', 'build'];
    const known = [...Object.keys(os), ...gates];
    const added = (k: string): boolean => !(k in os) && (gates.includes(k) || known.some((g) => k === `pre${g}` || k === `post${g}`));
    return [
      ...Object.keys(os).sort().filter((k) => ns[k] !== os[k]).map((k) => `script ${k}`),
      ...Object.keys(ns).sort().filter(added).map((k) => `script ${k}`),
      ...['jest', 'vitest', 'mocha', 'ava', 'nyc', 'c8', 'eslintConfig', 'eslintIgnore', 'prettier'].filter((k) => !isDeepStrictEqual(o[k], n[k])),
    ].join(', ');
  }
  const tables = name === 'pyproject.toml'
    ? /^\[+ *tool\.(pytest|ruff|mypy|pyright|basedpyright|pylint|flake8|coverage|black|isort)[\] .]/
    : /^\[+ *(workspace\.)?lints[\] .]/;
  return tomlTables(tables, before) === tomlTables(tables, after) ? '' : 'check settings';
}
/** The tables whose header matches, without comments and empty lines. */
function tomlTables(header: RegExp, toml: string): string {
  let on = false;
  return toml.split(/\r?\n/).filter((l) => {
    if (/^\s*(#|$)/.test(l)) return false;
    if (l.startsWith('[')) on = header.test(l);
    return on;
  }).join('\n');
}

/** Runs a command of the project's checks (a gate, tests) for at most CHECK_TIMEOUT seconds; its exit
 *  code, 124 when it was stopped with everything it started. A test runner's own limit is not enough:
 *  a test that never yields (a loop over resolved promises) keeps the runner's timers from firing. */
export async function checkLimited(command: readonly string[], options: StartOptions = {}): Promise<number> {
  const dir = tempDir();
  const code = await start(...limitedCommand(config.CHECK_TIMEOUT, path.join(dir, 'status'), command), { stdout: 'inherit', stderr: 'inherit', ...options }).done;
  remove(dir);
  return code;
}

const AT_INSTALL = ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare', 'pnpm:devPreinstall'];
/** "path: script" for each script that runs when dependencies are installed and is new or another one, in any
 *  package.json: such a script runs before the checks, and could prepare them. */
export function installScriptsChanged(dir: string, base: string, head: string): { path: string; script: string }[] {
  const scripts = (at: string, file: string): Json => ((parseJson<Json | null>(run('git', ['show', `${at}:${file}`], { cwd: dir, stderr: 'drop' }).stdout)?.['scripts'] ?? {}) as Json);
  return changedFiles(dir, base, head).filter(([status, file]) => status !== 'D' && sameName(path.basename(file)) === 'package.json').flatMap(([, file]) => {
    const [before, after] = [scripts(base, file), scripts(head, file)];
    return AT_INSTALL.filter((s) => after[s] !== undefined && after[s] !== before[s]).map((script) => ({ path: file, script }));
  });
}

export interface CheckChange {
  kind: 'refused' | 'noted';   // noted: it came or went with its whole folder, so it rules over no code that was there before
  status: string;              // as git diff --name-status gives it
  path: string;
  what: string;
}
/** The changed files between two commits, as [status, path]. */
export const changedFiles = (dir: string, base: string, head: string): [status: string, path: string][] =>
  (git(['-c', 'core.quotePath=false', 'diff', '--name-status', '--no-renames', base, head], dir) ?? '').split('\n')
    .filter(Boolean).map((l) => { const [status = '', p = ''] = l.split('\t'); return [status, p]; });

/** Each change to what decides the checks. */
export function checkChanges(dir: string, base: string, head: string): CheckChange[] {
  const show = (at: string, file: string): string => run('git', ['show', `${at}:${file}`], { cwd: dir, stderr: 'drop' }).stdout;
  return changedFiles(dir, base, head).flatMap(([status, file]): CheckChange[] => {
    let what = 'configuration file';
    if (isManifest(file)) {
      if (status === 'A') return [];
      what = status === 'D' ? 'deleted' : manifestChanged(path.basename(file).toLowerCase(), show(base, file), show(head, file));
      if (!what) return [];
    } else if (!isCheckFile(file)) return [];
    // The rule for existing tests already covers one that is also a test file.
    else if (config.TESTS_ARE_LOAD_BEARING && status !== 'A' && isTestFile(file)) return [];
    const folder = path.dirname(file);
    const other = status === 'A' ? base : status === 'D' ? head : null;
    const alone = other !== null && folder !== '.' && !gitOk(['cat-file', '-e', `${other}:${folder}`], dir);
    return [{ kind: alone ? 'noted' : 'refused', status, path: file, what }];
  });
}

const SWITCHES_OFF = /eslint-disable|@ts-(?:ignore|nocheck|expect-error)|biome-ignore|(?:istanbul|c8|v8) ignore|#\s*type:\s*ignore|#\s*noqa|pylint:\s*disable|\/\/\s*nolint|#!?\[(?:allow|ignore)\b|\b(?:it|test|describe|suite)\.(?:skip|only|todo)\b|\bx(?:it|describe)\s*\(|pytest\.mark\.(?:skip|xfail)|\bt\.Skip/;
/** "path:line: text" for each added line that switches a check off. */
export function suppressionsAdded(dir: string, base: string, head: string): string[] {
  const diff = git(['-c', 'core.quotePath=false', 'diff', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', base, head, '--', '.', ':!*.md'], dir) ?? '';
  let file = '';
  let line = 0;
  const found: string[] = [];
  for (const l of diff.split('\n')) {
    const name = /^\+\+\+ (?:b\/)?(.*?)\t?$/.exec(l);
    const at = /^@@ -\S+ \+(\d+)/.exec(l);
    if (name) file = name[1]!;
    else if (at) line = Number(at[1]);
    else if (l.startsWith('+')) {
      const text = l.slice(1);
      if (SWITCHES_OFF.test(text)) found.push(`${file}:${line}: ${text.trim().replaceAll('`', '').slice(0, 140)}`);
      line++;
    }
  }
  return found;
}
