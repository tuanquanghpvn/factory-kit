// Settings: the config layers, the repository's shared file and the language presets.
import path from 'node:path';
import { die, log } from './io.ts';
import { sameName } from './same-name.ts';
import { distrustRepositories, run, runPushHooks } from './proc.ts';
import { isDir, isFile, readText, realDir } from './files.ts';
import { inData, kit } from './kit.ts';

const defaults = {
  BASE_BRANCH: '', MAX_REVIEW: 8, MAX_CHANGED_LINES: 400, MAX_ROUNDS: 3,
  ALLOWED_AUTHORS: '', FACTORY_ACCOUNT: '', AGENT_ANSWERS: 'off',
  PROTECTED_GLOBS: '.factory/** .claude/** .github/workflows/**',
  CHECK_GLOBS: '',   // defaults.conf has the list
  PRINCIPLES: 'product:docs/PRODUCT.md design:docs/DESIGN.md threats:docs/THREAT_MODEL.md',
  TESTS_ARE_LOAD_BEARING: true,
  LANGUAGE: '', TEST_FILE_REGEX: '', TEST_FILES_CMD: '', CONTRACT_GLOBS: 'docs/plans/*.md', STACKING: true,
  REQUIRED_FAST: '', REQUIRED_FULL: '',
  GATE_CMD_TYPES: '', GATE_CMD_LINT: '', GATE_CMD_TEST: '', GATE_CMD_BUILD: '',
  GATES_PARALLEL: false, BASELINE_GATES: 'full', BASELINE_REUSE: 86400, PUSH_HOOKS: true, SETUP_CMD: '', CHECK_TIMEOUT: 900,
  REMOVE_WORKTREE_ON_SUCCESS: true,
  FEATURE_BRANCH_PREFIX: 'factory/feat-', BUG_BRANCH_PREFIX: 'factory/fix-',
  BUG_FIX_REVIEW: 'human', ALLOW_TOOLS_ON_PUBLIC_REPO: false,
  SPEC_IN_PR: true, REMOTE_CLAIM: true, SAVED_WORK: 'local', ALLOW_SAVED_WORK_ON_PUBLIC_REPO: false, CONTEXT_DIR: '.factory-context',
  SUPERPOWERS_SCRIPT_DIRS: '',
  CLAUDE_BIN: 'claude', IMPLEMENT_MODEL: '', VERIFY_MODEL: '', CLAUDE_EXTRA_ARGS: '',
  IMPLEMENT_EFFORT: '', VERIFY_EFFORT: '', IMPLEMENT_PERMISSION_MODE: 'dontAsk',
  // Checked by checkReviewers, so they stay as written.
  VERIFIER_ROUNDS: '3', REVIEWERS: '', REVIEWER_ROUNDS: '3', REVIEWER_TIMEOUT: '1800',
  REVIEWER_CODEX_MODEL: '', REVIEWER_CODEX_EFFORT: 'high', REVIEWER_CLAUDE_MODEL: '', REVIEWER_CLAUDE_LEVEL: 'high',
  BASE_CHECK: true,
  APP_START_CMD: '', APP_READY_CMD: '', APP_READY_TIMEOUT: 120,
  TESTER: 'auto', TESTER_MODEL: '', TESTER_EFFORT: '', TESTER_TIMEOUT: 1800, TESTER_TOOLS: '',   // checked by testerProblem
  QA_HOSTS: '', QA_TOOLS: '', QA_AWS_PROFILE: '', QA_CHECK_CMD: '', QA_MODEL: '', QA_EFFORT: '', QA_TIMEOUT: 1800,   // checked by setupProblems
  BEFORE_PICTURES: false, PR_PICTURES: false,
  USE_CAFFEINATE: true, NOTIFY: true, REX_TABS: false,
  RUN_RETENTION_DAYS: 90,
  MAX_TEST_LINES: 800, MAX_DELETED_LINES: 2000, GENERATED_GLOBS: '**/__snapshots__/** **/*.snap',
  AUTO_SYNC: true, SYNC_SETTLE_DAYS: 30,
  CLAUDE_PREFLIGHT: true, CLAUDE_PREFLIGHT_MODEL: 'haiku',
  REVIEW_REMINDER_RUNS: 10,
  REVIEW_COMMENTS_FROM: 'everyone', REVIEW_BOTS: false,
  WATCH: false, WATCH_MAX_ACTIVE: 1, WATCH_INTERVAL: 300, WATCH_LOOK: 3, WATCH_STALE_AFTER: 1800,
  STEWARD: false, STEWARD_ROUNDS: 3,
  ROUTINES_MAX_WEEKLY: 5, ROUTINE_TIMEOUT: 1800,
  MAX_COST_PER_RUN: '', MAX_COST_PER_DAY: '', NOTIFY_WEBHOOK: '',   // empty: no limit, none
  AI_REVIEW: true, AI_REVIEW_ROUNDS: 3, AI_REVIEW_LEVEL: 'high',
  CODE_REVIEW_RUN_CODE: 'allowed', CODE_REVIEW_MAX_LINES: 3000, CODE_REVIEW_CODEX: false, CODE_REVIEW_HOLD: 7200,
  RUN_IN: 'host', RUN_IMAGE: 'factory-kit', RUN_CPUS: '2', RUN_MEMORY: '8g', NETWORK_ALLOW: '',   // checked by containerProblem
  WORKTREE_ROOT: path.join(process.env['HOME'] || '~', 'factory-worktrees'),
};
export type Config = typeof defaults;
type Key = keyof Config;
const keys = Object.keys(defaults) as Key[];

/** The settings; the defaults until loadConfig. */
export const config: Config = { ...defaults };
/** The config files that were read, the first one weakest. */
export let configFiles: string[] = [];

export const words = (text: string): string[] => text.split(/\s+/).filter(Boolean);
const quoted = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

/** The values of VARS after bash ran SCRIPT. The config files are shell, and so is saved state. */
function shellValues(script: string, args: string[], vars: readonly string[]): string[] | null {
  const print = vars.map((v) => `"\${${v}-}"`).join(' ');
  const r = run('bash', ['--norc', '-c', `{ ${script}\n} >&2 </dev/null; printf '%s\\0' ${print}`, 'bash', ...args]);
  return r.code === 0 ? r.stdout.split('\0').slice(0, -1) : null;
}

/** A file of KEY=VALUE lines written by saveEnv; '' for a key it does not have. Null: no such file. */
export function readEnv<K extends string>(file: string, vars: readonly K[]): Record<K, string> | null {
  if (!isFile(file)) return null;
  const values = shellValues(`unset ${vars.join(' ')}; . "$1" || exit 1`, [file], vars);
  if (!values) return null;
  return Object.fromEntries(vars.map((v, i) => [v, values[i] ?? ''])) as Record<K, string>;
}
/** Plain values without quotes, as bash's %q wrote them. */
export const envText = (values: Record<string, string | number>): string =>
  Object.entries(values).map(([k, v]) => `${k}=${/^[\w./:@%+-]+$/.test(String(v)) ? v : quoted(String(v))}\n`).join('');

// Config layers, later wins:
//   1. the defaults above
//   2. <kit>/defaults.conf          shipped with the kit; updated with the plugin, do not edit
//   3. <repository>/.factory/config.conf   some keys only, see SHARED_KEYS
//   4. <hub>/config.conf            this machine (WORKTREE_ROOT, ...)
//   5. <data>/config.conf           this repository
//   6. environment (FACTORY_CLAUDE_BIN, FACTORY_WORKTREE_ROOT), for tests and one-off runs
// The hub itself moves only with FACTORY_HUB_DIR: its location is needed before any config file.
export function loadConfig(): Config {
  const own = [path.join(kit.hub, 'config.conf'), ...(kit.data ? [inData('config.conf')] : [])].filter(isFile);
  const kitDefaults = path.join(kit.dir, 'defaults.conf');
  const sharedFile = sharedConfigFile();
  const shared = sharedFile ? readSharedConfig(sharedFile) : {};
  configFiles = [kitDefaults, ...(sharedFile ? [sharedFile] : []), ...own];
  // A repository only adds to these two.
  const added = (['PROTECTED_GLOBS', 'CHECK_GLOBS'] as const).flatMap((k) => {
    const more = shared[k];
    delete shared[k];
    return more ? [`${k}="$${k} "${quoted(more)}`] : [];
  });
  const set = (values: object): string => Object.entries(values).map(([k, v]) => `${k}=${quoted(String(v))}`).join('\n');
  const values = shellValues(
    [set(defaults), '. "$1" || exit 1', set(shared), ...added, 'shift', 'for f in "$@"; do . "$f" || exit 1; done'].join('\n'),
    [kitDefaults, ...own], keys);
  if (!values) die(`could not read the settings: ${configFiles.join(', ')}`);
  keys.forEach((k, i) => setValue(k, values[i] ?? ''));

  for (const k of ['IMPLEMENT_EFFORT', 'VERIFY_EFFORT', 'TESTER_EFFORT', 'QA_EFFORT'] as const) {
    if (!['', 'low', 'medium', 'high', 'xhigh', 'max'].includes(config[k])) {
      warn(`${k} must be low, medium, high, xhigh or max, not '${config[k]}': using Claude Code's default`);
      config[k] = '';
    }
  }
  // These are about trust: what is not understood is never taken for the wider meaning.
  if (config.FACTORY_ACCOUNT && !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(config.FACTORY_ACCOUNT)) {
    die(`FACTORY_ACCOUNT must be one GitHub login of a user account (not a GitHub App), not '${config.FACTORY_ACCOUNT}'`);
  }
  if (config.RUN_IN !== 'host' && config.RUN_IN !== 'container') die(`RUN_IN must be host or container, not '${config.RUN_IN}'`);
  // What a review costs, and when it ends: a wrong value is not replaced by another one.
  const rounds = values[keys.indexOf('AI_REVIEW_ROUNDS')] ?? '';
  if (!/^[1-9][0-9]*$/.test(rounds)) die(`AI_REVIEW_ROUNDS must be a whole number of at least 1, not '${rounds}'`);
  if (!['low', 'medium', 'high', 'xhigh'].includes(config.AI_REVIEW_LEVEL)) die(`AI_REVIEW_LEVEL must be low, medium, high or xhigh, not '${config.AI_REVIEW_LEVEL}'`);
  distrustRepositories(config.RUN_IN === 'container');
  runPushHooks(config.PUSH_HOOKS);
  if (config.AGENT_ANSWERS !== 'off' && config.AGENT_ANSWERS !== 'sourced') {
    warn(`AGENT_ANSWERS must be off or sourced, not '${config.AGENT_ANSWERS}': using off`);
    config.AGENT_ANSWERS = 'off';
  }
  if (!['dontAsk', 'auto'].includes(config.IMPLEMENT_PERMISSION_MODE)) {
    warn(`IMPLEMENT_PERMISSION_MODE must be dontAsk or auto, not '${config.IMPLEMENT_PERMISSION_MODE}': using dontAsk`);
    config.IMPLEMENT_PERMISSION_MODE = 'dontAsk';
  }
  if (!['local', 'remote'].includes(config.SAVED_WORK)) {
    warn(`SAVED_WORK must be local or remote, not '${config.SAVED_WORK}': using local`);
    config.SAVED_WORK = 'local';
  }
  const { bad } = readPrinciples(config.PRINCIPLES);
  if (bad.length) warn(`PRINCIPLES: ignored ${bad.map((w) => `'${w}'`).join(', ')}: each word is role:path, with a role of ${PRINCIPLE_ROLES.join(', ')} and a path in the repository`);
  applyLanguagePreset();
  const env = process.env;
  if (env['FACTORY_CLAUDE_BIN']) config.CLAUDE_BIN = env['FACTORY_CLAUDE_BIN'];
  if (env['FACTORY_WORKTREE_ROOT']) config.WORKTREE_ROOT = env['FACTORY_WORKTREE_ROOT'];
  if (env['FACTORY_CODE_REVIEW_HOLD']) config.CODE_REVIEW_HOLD = Number(env['FACTORY_CODE_REVIEW_HOLD']);
  config.WORKTREE_ROOT = config.WORKTREE_ROOT.replace(/^~\//, `${env['HOME'] || '~'}/`);
  if (isDir(config.WORKTREE_ROOT)) config.WORKTREE_ROOT = realDir(config.WORKTREE_ROOT) ?? config.WORKTREE_ROOT;
  kit.worktrees = kit.key ? path.join(config.WORKTREE_ROOT, kit.key) : '';
  return config;
}

const warn = (message: string): void => log(message);

function setValue(key: Key, text: string): void {
  const store = config as unknown as Record<string, string | number | boolean>;
  const fallback = defaults[key];
  if (typeof fallback === 'boolean') store[key] = text === 'true';
  else if (typeof fallback === 'number') {
    const seconds = ['CHECK_TIMEOUT', 'APP_READY_TIMEOUT', 'TESTER_TIMEOUT', 'QA_TIMEOUT', 'ROUTINE_TIMEOUT'].includes(key);
    const least = seconds ? 1 : 0;
    if (/^(0|[1-9][0-9]*)$/.test(text) && Number(text) >= least) store[key] = Number(text);
    else {
      warn(`${key} must be a whole number of at least ${least}${seconds ? ' (seconds)' : ''}, not '${text}': using ${fallback}`);
      store[key] = fallback;
    }
  } else store[key] = text;
}

// ---- the repository's shared settings -----------------------------------------
// <repository>/.factory/config.conf is committed with the code, so everyone who builds the
// repository gets the same gates, test layout and limits. It is read, never run: only KEY=VALUE
// lines for the keys below, without expansion. Machine and trust settings (who may queue work,
// budgets, tools, models) stay out of it: they belong to each person's hub.
export const SHARED_CONFIG_REL = '.factory/config.conf';
export const SHARED_KEYS = ['LANGUAGE', 'BASE_BRANCH', 'MAX_REVIEW', 'MAX_CHANGED_LINES', 'MAX_TEST_LINES', 'MAX_DELETED_LINES',
  'GENERATED_GLOBS', 'MAX_ROUNDS', 'PROTECTED_GLOBS', 'CHECK_GLOBS', 'TEST_FILE_REGEX', 'TEST_FILES_CMD', 'REQUIRED_FAST',
  'REQUIRED_FULL', 'GATE_CMD_TYPES', 'GATE_CMD_LINT', 'GATE_CMD_TEST', 'GATE_CMD_BUILD', 'GATES_PARALLEL', 'BASELINE_GATES', 'BASELINE_REUSE', 'SETUP_CMD',
  'CHECK_TIMEOUT', 'SPEC_IN_PR', 'CONTRACT_GLOBS', 'STACKING', 'PRINCIPLES', 'APP_START_CMD', 'APP_READY_CMD'] as const satisfies readonly Key[];
type Shared = Partial<Record<(typeof SHARED_KEYS)[number], string>>;

export function sharedConfigFile(): string | null {
  const f = path.join(kit.repo, SHARED_CONFIG_REL);
  return kit.repo && isFile(f) ? f : null;
}

/** Values as written: "double" (with \" and \\), 'single' or bare (up to a # comment). Other lines
 *  are ignored, with a note for a key that is not shared. */
export function readSharedConfig(file: string): Shared {
  const found: Shared = {};
  for (const line of (readText(file) ?? '').split(/\r?\n/)) {
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!;
    const raw = m[2]!;
    const double = /^"((?:[^"\\]|\\.)*)"/.exec(raw);
    const single = /^'([^']*)'/.exec(raw);
    const value = double ? double[1]!.replace(/\\(["\\$`])/g, '$1') : single ? single[1]! : raw.replace(/\s+#.*$/, '').trimEnd();
    if (!(SHARED_KEYS as readonly string[]).includes(key)) {
      if (process.env['FACTORY_QUIET_CONFIG'] !== '1') log(`${file}: ${key} is not a shared setting (ignored; set it in the hub)`);
      continue;
    }
    found[key as keyof Shared] = value.replaceAll('\t', ' ');
  }
  return found;
}

// ---- language presets ------------------------------------------------------------
type Language = 'node' | 'go' | 'rust' | 'python';
type Preset = Partial<Record<'TEST_FILE_REGEX' | 'TEST_FILES_CMD' | 'REQUIRED_FAST' | 'REQUIRED_FULL' | 'GATE_CMD_TYPES' | 'GATE_CMD_LINT' | 'GATE_CMD_TEST', string>>;

/** From the files at the root. package.json wins (the factory started with Node). */
export function detectLanguage(dir: string): Language {
  const has = (...files: string[]): boolean => files.some((f) => isFile(path.join(dir, f)));
  if (has('package.json')) return 'node';
  if (has('go.mod')) return 'go';
  if (has('Cargo.toml')) return 'rust';
  return has('pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt') ? 'python' : 'node';
}

/** The defaults for a language. */
export function languagePreset(language: Language, dir: string): Preset {
  const required = { REQUIRED_FAST: 'types lint', REQUIRED_FULL: 'types lint test' };
  switch (language) {
    case 'node':
      return { TEST_FILE_REGEX: '(^|/)(__tests__|tests?)/|\\.(test|spec)\\.[cm]?[jt]sx?$', TEST_FILES_CMD: 'npm test --', ...required };
    case 'go':
      return { TEST_FILE_REGEX: '_test\\.go$', TEST_FILES_CMD: 'factory-test-files go', ...required,
        GATE_CMD_TYPES: 'go build ./...', GATE_CMD_LINT: 'go vet ./...', GATE_CMD_TEST: 'go test ./...' };
    case 'rust':
      return { TEST_FILE_REGEX: '(^|/)tests/.*\\.rs$', TEST_FILES_CMD: 'factory-test-files cargo', ...required,
        GATE_CMD_TYPES: 'cargo check --all-targets', GATE_CMD_LINT: 'cargo clippy --all-targets -- -D warnings', GATE_CMD_TEST: 'cargo test' };
    case 'python': {
      const tool = isFile(path.join(dir, 'uv.lock')) ? 'uv run ' : isFile(path.join(dir, 'poetry.lock')) ? 'poetry run ' : '';
      const pytest = tool ? `${tool}pytest -q` : 'python -m pytest -q';
      const typed = isFile(path.join(dir, 'mypy.ini')) || /^\[tool\.mypy\]/m.test(readText(path.join(dir, 'pyproject.toml')) ?? '');
      return { TEST_FILE_REGEX: '(^|/)tests?/.*\\.py$|(^|/)test_[^/]*\\.py$|_test\\.py$', TEST_FILES_CMD: pytest,
        GATE_CMD_LINT: `${tool}ruff check .`, GATE_CMD_TEST: pytest,
        ...(typed ? { GATE_CMD_TYPES: `${tool}mypy .`, ...required } : { REQUIRED_FAST: 'lint', REQUIRED_FULL: 'lint test' }) };
    }
  }
}

/** Fills each of these settings that no config file set. */
function applyLanguagePreset(): void {
  const dir = kit.repo || process.cwd();
  config.LANGUAGE ||= detectLanguage(dir);
  if (!['node', 'go', 'rust', 'python'].includes(config.LANGUAGE)) {
    log(`LANGUAGE=${config.LANGUAGE} is not one of node, go, rust, python: using node`);
    config.LANGUAGE = 'node';
  }
  for (const [k, v] of Object.entries(languagePreset(config.LANGUAGE as Language, dir))) config[k as keyof Preset] ||= v;
}

// ---- paths against the settings ----------------------------------------------------
/** A shell pattern: * and ** both cross "/"; a leading "**" + "/" also matches at the root. */
export function globMatch(file: string, glob: string): boolean {
  const g = glob.replaceAll('**', '*');
  return shellPattern(g).test(file) || (g.startsWith('*/') && shellPattern(g.slice(2)).test(file));
}
function shellPattern(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    const close = c === '[' ? glob.indexOf(']', i + 2) : -1;
    if (c === '*') re += '.*';
    else if (c === '?') re += '.';
    else if (close > 0) { re += '[' + glob.slice(i + 1, close).replace(/^!/, '^').replaceAll('\\', '\\\\') + ']'; i = close; }
    else re += c.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 's');
}
/** The first of these globs that a path matches. */
export const globOf = (file: string, globs: string): string | null => words(globs).find((g) => globMatch(file, g)) ?? null;
/** The same, also when only a file system that ignores case takes the path for one of them: for what is forbidden. */
export const globOfAny = (file: string, globs: string): string | null => globOf(file, globs) ?? words(globs).find((g) => globMatch(sameName(file), sameName(g))) ?? null;
/** What no unattended run may change: PROTECTED_GLOBS and the principles documents, one that is missing too. */
export const protectedGlobs = (): string => [...words(config.PROTECTED_GLOBS), ...principles().map((p) => p.path)].join(' ');
export const protectedMatch = (file: string): string | null => globOfAny(file, protectedGlobs());

// ---- the principles documents --------------------------------------------------------
export const PRINCIPLE_ROLES = ['product', 'design', 'threats'] as const;
export type PrincipleRole = (typeof PRINCIPLE_ROLES)[number];
export interface Principle { role: PrincipleRole; path: string }

/** The documents that a value of PRINCIPLES names, and its words that name none. A path is also used as a
 *  glob and in a command of a prompt, so it has letters, digits and . _ + @ - only. */
export function readPrinciples(value: string): { found: Principle[]; bad: string[] } {
  const found: Principle[] = [];
  const bad: string[] = [];
  for (const word of words(value)) {
    const [, name = '', file = ''] = /^([a-z]+):(.+)$/.exec(word) ?? [];
    const role = PRINCIPLE_ROLES.find((r) => r === name);
    const inRepository = file.split('/').every((part) => /^[\p{L}\p{N}._+@][\p{L}\p{N}._+@-]*$/u.test(part) && !['.', '..', '.git'].includes(part));
    if (!role || !inRepository) bad.push(word);
    else if (!found.some((p) => p.role === role && p.path === file)) found.push({ role, path: file });
  }
  return { found, bad };
}
/** The documents that PRINCIPLES names, whether they exist or not. */
export const principles = (): Principle[] => readPrinciples(config.PRINCIPLES).found;

const classes: Record<string, string> = { alpha: 'A-Za-z', digit: '0-9', alnum: 'A-Za-z0-9', upper: 'A-Z', lower: 'a-z', space: '\\s', punct: '!-\\/:-@\\[-`{-~' };
export function isTestFile(file: string): boolean {
  // TEST_FILE_REGEX is an extended regular expression, as grep -E takes it.
  const re = config.TEST_FILE_REGEX.replace(/\[:([a-z]+):\]/g, (all, name: string) => classes[name] ?? all);
  try { return new RegExp(re).test(file); } catch { return die(`TEST_FILE_REGEX is not a regular expression: ${config.TEST_FILE_REGEX}`); }
}
