// What a commit of saved work holds, and the checks before one leaves this machine and after one comes.
//
//   state.json     where the work stopped: commits, times, names. Data, never a script
//   question.md, reason.md, summary.md, findings.json, rootcause.md    as next to the saved state here
//   work/          every file of the worktree, uncommitted and untracked ones included, ignored ones not
//
// Its first parent is the commit the work stopped at. What comes from origin is not trusted: only these
// names are read, each value has its form, and no path in it is ever used to write a file here except by
// git, into the worktree.
import fs from 'node:fs';
import path from 'node:path';
import { ignoredThere, putTreeThere, snapshotThere } from '../container/there.ts';
import { config, protectedMatch, readEnv } from './config.ts';
import { isFile, parseJson, readText, remove, tempDir, writeAtomic } from './files.ts';
import { inData, kit } from './kit.ts';
import { saveEnv, savedStateOf } from './parked.ts';
import { git, placeOf, run } from './proc.ts';
import { sameName } from './same-name.ts';
import { isAncestor, treeOf } from './saved-ref.ts';
import { looksSecret, scrubSecrets, sha256, SOURCE_FILE } from './text.ts';

// ---- its shape -----------------------------------------------------------------------------
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const RUN = /^\d{8}T\d{6}Z-\d+$/;
const BRANCH = /^(?!.*(?:\.\.|\/\/|@\{|\.lock(?:\/|$)))[\p{L}\p{N}_][\p{L}\p{N}._+@#/-]*$/u;
const LINE = /^[^\0-\x1f\x7f]{0,300}$/;
const or = (re: RegExp): RegExp => new RegExp(`^$|${re.source}`, re.flags);
/** The keys of parked/N/state.env and bugs/N/investigation.env that travel, all but the Claude session:
 *  that one is only on the machine it ran on. */
export const STATE_FORM = {
  PARKED_PHASE: /^(?:feature|fix|investigate)$/, PARKED_RUN: RUN, PARKED_AT: TIME, FIRST_RUN: RUN, FIRST_AT: TIME, PARKED_SHA: SHA,
  PARKED_TREE: /^[0-9a-f]{64}$/, PARKED_REASON: /^[a-z0-9_:]{1,80}$/, SAVED_BASE: or(BRANCH), SAVED_BASE_SHA: SHA, SAVED_IMPL_BASE: or(SHA),
  SAVED_TRUNK: or(BRANCH), SAVED_STACKED_ON: or(BRANCH), SAVED_STACKED_PR: /^$|^https:\/\/[\w./:-]+$/, SAVED_HASH: /^$|^[0-9a-f]{64}$/,
  SAVED_SPEC_IN_PR: /^(?:|true|false)$/, SAVED_ROOTCAUSE_STATUS: LINE, SAVED_HANDED_BACK_AT: or(TIME), SAVED_REVIEWED_SHA: or(SHA), SAVED_JUDGED_SHA: or(SHA), INVESTIGATE_BASE: or(SHA),
} as const;
/** Keys that a state of an older version does not have. */
const NEWER: readonly string[] = ['SAVED_JUDGED_SHA'];
/** The keys of bugs/N/state.env: an accepted investigation. */
export const BUG_FORM = {
  INVESTIGATED_SHA: SHA, INVESTIGATED_AT: TIME, INVESTIGATE_BASE: SHA, SAVED_BASE_SHA: SHA, LOCKED_TESTS: /^[^\0]{1,20000}$/, REPRO_LINE: /^REPRODUCE: [^\0-\x1f\x7f]{1,200}$/,
  ASKED_RUN: or(RUN), ASKED_AT: or(TIME),
} as const;
type Values<F> = Record<keyof F & string, string>;
const TEXTS = ['question.md', 'reason.md', 'summary.md', 'findings.json', 'rootcause.md'] as const;
type Texts = Partial<Record<(typeof TEXTS)[number], string>>;
const MOST = 2 ** 20;   // bytes of one of these files

/** root-cause: an accepted investigation that waits for the human's approval. */
export type SavedKind = 'feature' | 'fix' | 'investigate' | 'root-cause';
interface State { version: 1; issue: number; branch: string; kind: SavedKind; state: Values<typeof STATE_FORM> | null; bug: Values<typeof BUG_FORM> | null }
export interface SavedWork extends State { tree: string; work: string; head: string; texts: Texts }

function formProblem(form: Record<string, RegExp>, values: unknown): string {
  if (!values || typeof values !== 'object' || Array.isArray(values)) return 'is not an object';
  const given = values as Record<string, unknown>;
  const extra = Object.keys(given).find((k) => !Object.hasOwn(form, k));
  if (extra !== undefined) return 'has a key that does not belong there';
  const bad = Object.keys(form).find((k) => (given[k] !== undefined || !NEWER.includes(k)) && (typeof given[k] !== 'string' || !form[k]!.test(given[k])));
  return bad ? `has no valid ${bad}` : '';
}
const testPath = (p: string): boolean => /^[^-/\0-\x1f][^\0-\x1f]*$/.test(p) && p.split('/').every((part) => !['', '.', '..', '.git'].includes(sameName(part)));
/** Why this is no state of issue N on BRANCH; '' when it is one. */
export function stateProblem(s: unknown, n: number, branch: string): string {
  const v = s as Partial<State> | null;
  if (!v || typeof v !== 'object' || v.version !== 1) return 'its state.json is not of a version this kit reads';
  if (v.issue !== n || v.branch !== branch) return 'it is of another issue';
  const kinds: SavedKind[] = branch.startsWith(config.BUG_BRANCH_PREFIX) ? ['fix', 'investigate', 'root-cause'] : ['feature'];
  if (!kinds.includes(v.kind!)) return 'its kind does not fit the issue';
  const wantsState = v.kind !== 'root-cause';
  const wantsBug = v.kind === 'fix' || v.kind === 'root-cause';
  if (wantsState !== !!v.state || wantsBug !== !!v.bug) return 'its state.json is not complete';
  const wrong = (v.state && formProblem(STATE_FORM, v.state)) || (v.bug && formProblem(BUG_FORM, v.bug));
  if (wrong) return `its state.json ${wrong}`;
  if (v.state && v.state.PARKED_PHASE !== v.kind) return 'its phase does not fit its kind';
  if (v.state && v.kind === 'investigate' && !v.state.INVESTIGATE_BASE) return 'its state.json has no valid INVESTIGATE_BASE';
  if (v.state && v.kind !== 'investigate' && !['SAVED_BASE', 'SAVED_TRUNK', 'SAVED_IMPL_BASE', 'SAVED_HASH'].every((k) => v.state![k as keyof typeof STATE_FORM])) return 'its state.json is not complete';
  if (v.bug && !v.bug.LOCKED_TESTS.split('\n').every(testPath)) return 'a locked test is not a path in the repository';
  return '';
}
/** The commit the work stopped at, and the one of the base branch it was built on. */
const commitsOf = ({ state, bug }: State): { head: string; base: string } => ({ head: state?.PARKED_SHA ?? bug!.INVESTIGATED_SHA, base: state?.SAVED_BASE_SHA ?? bug!.SAVED_BASE_SHA });
function belongTogether(s: State): boolean {
  const { head, base } = commitsOf(s);
  const older = [base, s.state?.SAVED_IMPL_BASE, s.state?.INVESTIGATE_BASE, s.state?.SAVED_REVIEWED_SHA, s.state?.SAVED_JUDGED_SHA, s.bug?.INVESTIGATED_SHA, s.bug?.INVESTIGATE_BASE];
  return older.every((c) => !c || isAncestor(c, head));
}
/** Why this is no store of findings; '' when it is one. */
export function findingsProblem(text: string): string {
  const all = parseJson<unknown>(text);
  const ok = Array.isArray(all) && all.every((f: Record<string, unknown> | null) => f && typeof f === 'object' && /^F[0-9]+$/.test(String(f['id']))
    && ['reviewer', 'severity', 'path', 'title', 'body', 'evidence'].every((k) => typeof f[k] === 'string')
    && ['pass', 'line', 'declines'].every((k) => typeof f[k] === 'number') && ['introduced', 'in_task', 'asked', 'open'].every((k) => typeof f[k] === 'boolean')
    && [undefined, 'asked', 'settled'].includes(f['human'] as string | undefined) && ['undefined', 'string'].includes(typeof f['settled_by'])
    && (f['answer'] === null || (typeof f['answer'] === 'object' && typeof (f['answer'] as { text?: unknown }).text === 'string' && ['fixed', 'declined'].includes((f['answer'] as { status: string }).status))));
  return ok ? '' : 'its findings.json has another form';
}

// ---- what may be in the files ----------------------------------------------------------------
const inRepo = (args: readonly string[], options = {}) => run('git', ['-c', 'core.quotePath=false', ...args], { stderr: 'drop', cwd: kit.repo, ...options });

/** Why the files of TREE, compared with BASE, may not travel: a protected path (Claude Code would load
 *  settings from one), the folder the runner writes its own files to, a link that leaves the repository, a
 *  repository in the repository. '' when they may. */
export function filesProblem(base: string, tree: string): string {
  const r = inRepo(['diff-tree', '-r', '-z', '--raw', '--no-renames', `${base}^{tree}`, tree]);
  if (r.code !== 0) return 'its changes cannot be read';
  const parts = r.stdout.split('\0');
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [, mode = '', , blob = ''] = parts[i]!.split(' ');
    const file = parts[i + 1]!;
    const top = sameName(config.CONTEXT_DIR);
    if (sameName(file) === top || sameName(file).startsWith(top + '/')) return `it holds \`${file}\`, the folder of the runner's own files`;
    if (protectedMatch(file)) return `it changes the protected path \`${file}\``;
    if (mode === '160000') return `\`${file}\` is a git repository of its own`;
    if (mode !== '120000') continue;
    const to = inRepo(['cat-file', 'blob', blob]).stdout;
    const at = path.posix.normalize(path.posix.join(path.posix.dirname(file), to));
    // x/.. is not where x is, when x is a link itself.
    const back = /(?:^|\/)(?!\.{1,2}\/)[^/]+\/(?:\.?\/)*\.\.(?:\/|$)/.test(to);
    if (!to || back || to.startsWith('/') || at === '..' || at.startsWith('../') || at.split('/').some((p) => sameName(p) === '.git')) return `\`${file}\` is a link that leaves the repository`;
  }
  return '';
}

const SECRET_FILE = /^(?:\.envrc|\.npmrc|\.netrc|\.pypirc|\.git-credentials|\.htpasswd|id_(?:rsa|dsa|ecdsa|ed25519)|credentials(?:\.json)?|secrets?\.(?:json|ya?ml|toml)|service[-_]?account.*\.json|.+\.(?:pem|key|p12|pfx|jks|keystore|ppk|tfstate))$/i;
const TEMPLATE = /(?:^|[._-])(?:example|sample|template|dist|defaults?)$/i;
/** .env, .env.local, .env-prod, prod.env, env.local; not env.ts or .env.example. */
function isEnvFile(name: string): boolean {
  const m = /^(.*\.|)env((?:\.|(?<=^(?:.*\.)env)-).+|)$/i.exec(name);
  const [before = '', after = ''] = m?.slice(1) ?? [];
  if (!before && !after) return false;
  return !TEMPLATE.test(before.replace(/\.$/, '')) && !TEMPLATE.test(after) && !SOURCE_FILE.test(after);
}
export const isSecretFile = (file: string): boolean => {
  const name = path.posix.basename(file);
  return SECRET_FILE.test(name) || isEnvFile(name) || /(?:^|\/)\.(?:aws|ssh)\//i.test(file);
};

/** The first file that looks like a secret, or holds one, in what origin does not have yet: each commit up
 *  to HEAD, and the uncommitted files. '' without one, null when it cannot be told. */
export function secretIn(base: string, head: string, work: string): string | null {
  const fresh = [head, '--not', base, '--remotes=origin'];
  const plain = ['--no-color', '--no-ext-diff', '--no-textconv', '--no-renames'];
  const files = [inRepo(['log', '--name-only', '-z', '--format=', ...plain, '--diff-filter=d', ...fresh]),
    inRepo(['diff', '--name-only', '-z', ...plain, '--diff-filter=d', head, work])];
  const patch = ['-p', '-U0', '--text', '--src-prefix=a/', '--dst-prefix=b/', ...plain];
  const texts = [inRepo(['log', '--cc', '--format=', ...patch, ...fresh]), inRepo(['diff', ...patch, head, work])];
  const messages = inRepo(['log', '-z', '--format=%B', ...fresh]);
  if ([...files, ...texts, messages].some((r) => r.code !== 0)) return null;
  const named = files.flatMap((r) => r.stdout.split('\0')).map((f) => f.replace(/^\n+/, '')).find(isSecretFile);
  if (named) return named;
  if (messages.stdout.split('\0').some((m) => looksSecret(m))) return 'a commit message';
  for (const part of texts.flatMap((r) => r.stdout.split(/^(?=diff --(?:git|cc|combined) )/m))) {
    // What was removed is not new. The rest, without the marks of the diff.
    const added = part.split('\n').filter((l) => !/^ ?-/.test(l)).map((l) => l.replace(/^[ +]{1,2}/, '')).join('\n');
    const file = /^\+\+\+ "?b\/(.*?)"?\t?$/m.exec(part)?.[1] ?? '';
    if (looksSecret(added, file)) return file || 'a changed file';
  }
  return '';
}

/** The tree of everything in a worktree that git does not ignore; its index stays as it is. */
export function snapshot(worktree: string): string | null {
  const there = placeOf(worktree);
  return there ? snapshotThere(there, worktree) : takeSnapshot(worktree);
}
function takeSnapshot(worktree: string): string | null {
  const index = path.join(tempDir('factory-index'), 'index');
  const own = git(['rev-parse', '--path-format=absolute', '--git-path', 'index'], worktree);
  if (!own) return null;
  if (isFile(own)) fs.copyFileSync(own, index);
  const there = { cwd: worktree, env: { GIT_INDEX_FILE: index } };
  const added = inRepo(['add', '-A'], { ...there, stderr: 'keep' });
  if (added.code !== 0 || added.stderr.includes('could not open directory')) return null;
  const tree = inRepo(['write-tree'], there);
  return tree.code === 0 ? tree.stdout.trim() : null;
}

/** The files that git ignores only by settings of this machine (core.excludesFile, .git/info/exclude), not by a
 *  .gitignore: they are not in the snapshot. Null when git cannot read the worktree. */
export function ignoredHere(worktree: string): string[] | null {
  const there = placeOf(worktree);
  if (there) return ignoredThere(there, worktree);
  const others = (how: string): string[] | null => {
    const r = inRepo(['ls-files', '-z', '--others', how], { cwd: worktree, stderr: 'keep' });
    return r.code !== 0 || r.stderr.includes('could not open directory') ? null : r.stdout.split('\0').filter(Boolean);
  };
  const [all, seen] = [others('--exclude-per-directory=.gitignore'), others('--exclude-standard')];
  if (!all || !seen) return null;
  const known = new Set(seen);
  return all.filter((f) => !known.has(f));
}
/** The first of them, for a comment. */
export const nameFiles = (files: readonly string[]): string =>
  files.slice(0, 10).map((f) => `\`${f.replace(/[\0-\x1f\x7f`]/g, '?')}\``).join(', ') + (files.length > 10 ? ` and ${files.length - 10} more` : '');

// ---- making one --------------------------------------------------------------------------------
/** Why it stays here: a word for run.json, and a sentence for the human. */
export interface Refused { why: string; category: string }
const refused = (category: string, why: string): Refused => ({ category, why });

/** The tree of the saved state of an issue with the files of its worktree. */
export function pack(n: number, branch: string, worktree: string): { tree: string; head: string } | Refused {
  const file = savedStateOf(n);
  const state = file ? readEnv(file, Object.keys(STATE_FORM) as (keyof typeof STATE_FORM)[]) : null;
  const bugFile = inData('bugs', String(n), 'state.env');
  const bug = readEnv(bugFile, Object.keys(BUG_FORM) as (keyof typeof BUG_FORM)[]);
  const kind = (state ? state.PARKED_PHASE : 'root-cause') as SavedKind;
  const saved: State = { version: 1, issue: n, branch, kind, state, bug };
  const wrong = stateProblem(saved, n, branch);
  if (wrong) return refused('state', `its saved state cannot be shared: ${wrong}`);
  const { head, base } = commitsOf(saved);
  // A commit that the agent has replaced since: those who judge start over there.
  for (const k of ['SAVED_REVIEWED_SHA', 'SAVED_JUDGED_SHA'] as const) if (state?.[k] && !isAncestor(state[k], head)) state[k] = '';
  if (!belongTogether(saved)) return refused('state', 'the commits of its saved state do not belong together');

  const work = snapshot(worktree);
  if (!work || git(['rev-parse', 'HEAD'], worktree) !== head) return refused('unreadable', 'git could not read all of the worktree');
  const files = filesProblem(base, treeOf(head)) || filesProblem(base, work);
  if (files) return refused('files', files);
  const secret = secretIn(base, head, work);
  if (secret === null) return refused('unreadable', 'git could not read all of its changes');
  if (secret) return refused('secret', `\`${secret}\` looks like a secret, or holds one`);

  const text = (dir: string, name: string): string | null => readText(path.join(dir, name));
  const dir = file ? path.dirname(file) : '';
  const found: [string, string | null][] = [
    ...(['question.md', 'reason.md', 'summary.md'] as const).map((f): [string, string | null] => [f, file && text(dir, f)]),
    ['findings.json', file && text(dir, 'findings.json')], ['rootcause.md', bug && text(path.dirname(bugFile), 'rootcause.md')],
  ];
  const entries = [`040000 tree ${work}\twork`];
  for (const [name, content] of [['state.json', JSON.stringify(saved, null, 2) + '\n'] as const, ...found.map(([f, t]) => [f, t === null ? null : f.endsWith('.json') ? scrubJson(t) : scrubSecrets(t, { quiet: true })] as const)]) {
    if (content === null) continue;
    if (Buffer.byteLength(content) > MOST || (name === 'state.json' && looksSecret(content))) return refused('state', `its ${name} is too large or holds what looks like a secret`);
    const blob = inRepo(['hash-object', '-w', '--stdin'], { input: content });
    if (blob.code !== 0) return refused('unreadable', 'git could not store it');
    entries.push(`100644 blob ${blob.stdout.trim()}\t${name}`);
  }
  const tree = inRepo(['mktree'], { input: entries.join('\n') + '\n' });
  return tree.code === 0 ? { tree: tree.stdout.trim(), head } : refused('unreadable', 'git could not store it');
}
/** JSON with every text in it scrubbed. */
function scrubJson(text: string): string {
  const value = parseJson(text);
  return JSON.stringify(value, (_, v: unknown) => (typeof v === 'string' ? scrubSecrets(v, { quiet: true }) : v), 2) + '\n';
}

// ---- reading one ---------------------------------------------------------------------------------
/** The kind that a commit says it is, for lists; nothing else of it is looked at. */
export const kindOf = (tip: string): string => parseJson<{ kind?: unknown } | null>(git(['cat-file', 'blob', `${tip}:state.json`], kit.repo))?.kind?.toString() ?? '';

/** The saved work in a fetched commit, or in words why it is not used. */
export function unpack(tip: string, n: number, branch: string): SavedWork | string {
  const tree = treeOf(tip);
  const list = inRepo(['ls-tree', '-l', '-z', tree]);
  if (!tree || list.code !== 0) return 'git cannot read it';
  const blobs = new Map<string, string>();
  let work = '';
  for (const line of list.stdout.split('\0').filter(Boolean)) {
    const [meta = '', name = ''] = line.split('\t');
    const [mode, , id = '', size] = meta.split(/ +/);
    if (name === 'work' && mode === '040000') work = id;
    else if (mode === '100644' && (name === 'state.json' || (TEXTS as readonly string[]).includes(name)) && Number(size) <= MOST) blobs.set(name, id);
    else return 'it holds a file that does not belong there, or one that is too large';
  }
  const read = (name: string): string | undefined => { const id = blobs.get(name); return id === undefined ? undefined : inRepo(['cat-file', 'blob', id]).stdout; };
  const state = parseJson<State>(read('state.json') ?? null);
  const wrong = stateProblem(state, n, branch);
  if (wrong || !state) return wrong;
  if (!work) return 'the files of the worktree are missing';
  const texts: Texts = {};
  for (const name of TEXTS) { const t = read(name); if (t !== undefined) texts[name] = t; }
  if (texts['findings.json'] !== undefined) { const p = findingsProblem(texts['findings.json']); if (p) return p; }
  if (state.bug && !texts['rootcause.md']) return 'the root cause report is missing';

  const { state: s, bug } = state;
  const { head, base } = commitsOf(state);
  if (!isAncestor(head, tip) || !belongTogether(state)) return 'its commits do not belong together';
  if (work !== treeOf(head) && (!s || s.PARKED_TREE === sha256(''))) return 'its files are not those of its commit';
  if (bug && !bug.LOCKED_TESTS.split('\n').every((t) => git(['cat-file', '-t', `${bug.INVESTIGATED_SHA}:${t}`], kit.repo) === 'blob')) return 'a locked test is not in its commit';
  return filesProblem(base, treeOf(head)) || filesProblem(base, work) || { ...state, tree, work, head, texts };
}

/** Writes it as the saved state of this machine, the state itself last. */
export function putHere(w: SavedWork): void {
  const [parked, bugs] = [inData('parked', String(w.issue)), inData('bugs', String(w.issue))];
  remove(parked);
  remove(bugs);
  if (w.bug) {
    writeAtomic(path.join(bugs, 'rootcause.md'), w.texts['rootcause.md'] ?? '');
    saveEnv(path.join(bugs, 'state.env'), w.bug);
  }
  if (!w.state) return;
  const dir = w.kind === 'investigate' ? bugs : parked;
  const { 'question.md': question = '', 'reason.md': reason = '', 'summary.md': summary = '', 'findings.json': findings } = w.texts;
  writeAtomic(path.join(dir, 'question.md'), question);
  writeAtomic(path.join(dir, 'summary.md'), summary);
  // A new Claude session goes on: it gets the summary of the one before with the reason.
  const known = !summary.trim() || reason.includes(summary.trim());
  writeAtomic(path.join(dir, 'reason.md'), known ? reason : `${reason.trimEnd()}\n\nWhat the agent said last, on another machine:\n\n${summary}`);
  if (findings !== undefined) writeAtomic(path.join(dir, 'findings.json'), findings);
  saveEnv(path.join(dir, w.kind === 'investigate' ? 'investigation.env' : 'state.env'), { ...w.state, PARKED_SESSION: '' });
}

/** Puts the uncommitted files of saved work into a clean worktree at the commit it stopped at. */
export function putFiles(tip: string, worktree: string): boolean {
  const work = git(['rev-parse', '-q', '--verify', `${tip}:work`], kit.repo);
  const elsewhere = placeOf(worktree);
  return !!work && (elsewhere ? putTreeThere(elsewhere, work, worktree) : putTree(work, worktree));
}
/** The same for the tree of these files. */
export function putTree(work: string, worktree: string): boolean {
  const there = { cwd: worktree };
  // Then back to uncommitted, as they were.
  if (inRepo(['read-tree', '-m', '-u', 'HEAD', work], there).code === 0 && inRepo(['reset', '-q'], there).code === 0
    && showIgnored(work, worktree) && hasFiles(work, worktree)) return true;
  inRepo(['reset', '-q', '--hard'], there);
  inRepo(['clean', '-fdq'], there);
  return false;
}
/** The worktree has just the files of WORK. Files in the index count also when this machine's own git ignores
 *  would leave them out, so WORK is the index they are compared with. */
function hasFiles(work: string, worktree: string): boolean {
  const there = { cwd: worktree, env: { GIT_INDEX_FILE: path.join(tempDir('factory-index'), 'index') } };
  return inRepo(['read-tree', work], there).code === 0 && inRepo(['add', '-A'], there).code === 0 && inRepo(['write-tree'], there).stdout.trim() === work;
}
/** New files that only this machine ignores would not be seen by the agent or in the next snapshot: git is told
 *  that they are to be added. */
function showIgnored(work: string, worktree: string): boolean {
  const added = inRepo(['diff', '--name-only', '-z', '--no-renames', '--diff-filter=A', 'HEAD', work], { cwd: worktree });
  if (added.code !== 0) return false;
  const ignored = added.stdout ? inRepo(['check-ignore', '-z', '--stdin'], { cwd: worktree, input: added.stdout }) : null;
  if (ignored && ignored.code > 1) return false;
  return !ignored?.stdout || inRepo(['add', '-N', '-f', '--pathspec-from-file=-', '--pathspec-file-nul'], { cwd: worktree, input: ignored.stdout, env: { GIT_LITERAL_PATHSPECS: '1' } }).code === 0;
}
