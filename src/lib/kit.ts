// Where everything is, and the names the factory uses on GitHub.
//
// The kit is code only: the plugin's version directory, or a development clone loaded with
// `claude --plugin-dir`. It never holds state. Three other places:
//   repository  the main checkout of the git repository the command runs in (any of its linked
//               worktrees resolves to it); FACTORY_REPO overrides
//   data        <hub>/repos/<owner__repo>/: config, runs, history, docs, overrides
//   worktrees   <WORKTREE_ROOT>/<owner__repo>/: one per issue, large and disposable
// Nothing is written inside the repository, its .git directory included.
import fs from 'node:fs';
import path from 'node:path';
import { ownRepository } from '../container/own-git.ts';
import { die, log } from './io.ts';
import { git, gitOk, placeOf } from './proc.ts';
import { runLong } from './stop.ts';
import { isFile, readJson, readText, realDir, writeAtomic } from './files.ts';
import { isDirIn, isFileIn, removeIn, writeIn } from './worktree-files.ts';

export const LABEL = {
  ready: 'factory:ready-to-implement',
  progress: 'factory:in-progress',
  review: 'factory:human-review',         // your turn: a draft PR waits for your review
  needsInfo: 'factory:needs-info',
  verified: 'factory:verified',
  rejected: 'factory:rejected',
  fixReview: 'factory:fix-review',        // a bug's root cause is posted: waiting for your approval
  changes: 'factory:changes-requested',   // you reviewed the draft PR: the factory addresses your comments
  steward: 'factory:steward',             // STEWARD: a conflict or a failed check of the draft PR is worked on next
  feature: 'factory:feature',
  bug: 'factory:bug',
  proposed: 'factory:proposed',           // a routine made this issue; it waits for your approval
  tooHard: 'factory:too-hard',            // given up as too hard; another model may do it (lib/too-hard.ts)
  aiReview: 'factory:ai-review',          // on any PR: the factory reviews it (/factory:code-review)
  qaPassed: 'factory:qa-passed',          // on a merged PR, from here on: what /factory:qa saw on DEV
  qaFailed: 'factory:qa-failed',
  qaManual: 'factory:qa-manual',
  qaSkipped: 'factory:qa-skipped',
} as const;
/** What QA says of a merged pull request: at most one of them. */
export const QA_LABELS: readonly string[] = [LABEL.qaPassed, LABEL.qaFailed, LABEL.qaManual, LABEL.qaSkipped];
/** Whose turn it is on an open pull request, or on its issue: one of them at a time. */
export const REVIEW_STATES: readonly string[] = [LABEL.aiReview, LABEL.review, LABEL.changes];
/** The labels that older versions named otherwise: the new name to the old one (renameLabels in lib/labels.ts). */
export const OLD_LABEL: Readonly<Record<string, string>> = {
  [LABEL.review]: 'factory:awaiting-review',
  [LABEL.aiReview]: 'factory:review-requested',
};
/** What a label is called now. The events of an issue, and records of older versions, can still have the old name. */
export const labelNow = (name: string): string => Object.keys(OLD_LABEL).find((now) => OLD_LABEL[now] === name) ?? name;
/** In the data folder, once renameLabels has moved the repository to the names of now. */
export const LABELS_NAMED = 'labels-named';
/** The names that LABEL can have on GitHub: also the old one, until the repository has been moved. */
export const labelNames = (label: string): string[] => {
  const old = OLD_LABEL[label];
  return old && (kit.remote || !isFile(inData(LABELS_NAMED))) ? [label, old] : [label];
};

/** The marker lines around the blocks of an issue body. */
export const BLOCK = {
  handoff: ['<!-- factory-handoff:v1 -->', '<!-- /factory-handoff -->'],
  spec: ['<!-- factory-spec:begin -->', '<!-- factory-spec:end -->'],
  plan: ['<!-- factory-plan:begin -->', '<!-- factory-plan:end -->'],
  bug: ['<!-- factory-bug:begin -->', '<!-- factory-bug:end -->'],
  contract: ['<!-- factory-contract:begin -->', '<!-- factory-contract:end -->'], // the task contract, as approved
  tests: ['<!-- factory-tests:begin -->', '<!-- factory-tests:end -->'],          // existing tests the human allows to change
} as const;
export const ROOTCAUSE_MARK = '<!-- factory-rootcause:v1 -->';
export const PARK_MARK = '<!-- factory-park:v1 -->';   // the runner handed the issue back
export const REFUSED_MARK = '<!-- factory-resume-refused:v1 -->';   // the saved work could not continue; the question before still holds

export interface Kit {
  readonly dir: string;    // the kit
  hub: string;
  repo: string;            // the main checkout, a real path; '' outside a repository
  key: string;             // owner__repo; '' without a usable origin
  data: string;            // '' without a key
  worktrees: string;       // set by loadConfig, which knows WORKTREE_ROOT
  remote: string;          // owner/name of a repository without a checkout here (--repo), else ''
}

const home = process.env['HOME'] || '~';
const hubDir = process.env['FACTORY_HUB_DIR'] || path.join(home, '.factory-hub');
export const kit: Kit = {
  dir: fs.realpathSync(path.join(import.meta.dirname, '..', '..')),
  hub: realDir(hubDir) ?? hubDir,
  repo: '', key: '', data: '', worktrees: '', remote: '',
};

/** owner__repo from a git remote URL (scp-like ssh, ssh://, https://, or a local path): the last
 *  two parts of its path, without .git. */
export function repoKeyOfUrl(url: string): string | null {
  let u = url.replace(/\/$/, '').replace(/\.git$/, '').replace(/^.*?:\/\//, '');
  u = u.replace(':', '/');   // host:owner/repo -> host/owner/repo
  const parts = u.split('/');
  const repo = parts.pop();
  const owner = parts.pop();
  if (!repo || !owner) return null;
  return `${owner}__${repo}`.replace(/[^A-Za-z0-9._-]/g, '_');
}

/** Where a remote is, as host/owner/name in lower case, from an https or ssh URL or user@host:path. '' for anything
 *  else, such as a path on this machine. A host is what the URL says: an alias of the ssh configuration is another one. */
export function placeOfUrl(url: string): string {
  const short = /^(?:[^@:/]+@)?([^@:/]+):(?![:/])(.+)$/.exec(url);
  const long = short || !/^(?:https|ssh):\/\//i.test(url) ? null : URL.parse(url);
  const [host, where] = short ? [short[1]!, short[2]!] : [long?.host.replace(/:22$/, '') ?? '', long?.pathname ?? ''];
  const name = where.replace(/^\/|\/$/g, '').replace(/\.git$/, '');
  return host && name ? `${host}/${name}`.toLowerCase() : '';
}

/** Where a push to origin goes: every URL, as git would use it. */
export const pushUrls = (): string[] => (git(['remote', 'get-url', '--push', '--all', 'origin'], kit.repo) ?? '').split('\n');

/** Finds the repository of a folder, and points the kit at it. */
export function useRepo(dir: string): void {
  kit.repo = kit.key = kit.data = '';
  ownRepository('', '');
  const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], dir);
  if (!common) return;
  // A submodule or an unusual layout: the checkout's own top level.
  const top = path.basename(common) === '.git' ? path.dirname(common) : git(['rev-parse', '--show-toplevel'], dir);
  if (!top) return;
  kit.repo = realDir(top) ?? '';
  ownRepository(common, kit.repo);
  const url = git(['remote', 'get-url', 'origin'], kit.repo);
  kit.key = (url && repoKeyOfUrl(url)) || '';
  if (kit.key) kit.data = path.join(kit.hub, 'repos', kit.key);
}
useRepo(process.env['FACTORY_REPO'] || process.cwd());

export const inData = (...parts: string[]): string => path.join(kit.data, ...parts);
export const inHub = (...parts: string[]): string => path.join(kit.hub, ...parts);
export const inKit = (...parts: string[]): string => path.join(kit.dir, ...parts);

/** Why the factory cannot serve this checkout, or null. Two clones of one repository on one
 *  machine would share locks, runs and worktrees, so only the registered one counts. */
export function repoProblem(): string | null {
  if (kit.remote) return `${kit.remote} is not set up on this machine, and this needs its checkout. Run it on the machine that has it`;
  if (!kit.repo) return 'not inside a git repository. Run factory commands from a checkout of the repository they serve.';
  if (!kit.key) return `${kit.repo} has no usable 'origin' remote; the factory names a repository's data after it (owner__repo).`;
  const have = readText(inData('checkout'))?.trim();
  if (have && have !== kit.repo && fs.existsSync(path.join(have, '.git')) && process.env['FACTORY_RELINK'] !== '1') {
    return `${kit.key} is registered at ${have}. Run from there, or run \`factory init --relink\` here to move the registration.`;
  }
  return null;
}
/** Goes to the main checkout of the repository this command serves; ends the command without one. */
export function enterRepo(): string {
  const problem = repoProblem();
  if (problem) die(problem);
  process.chdir(kit.repo);
  return kit.repo;
}
export const isSetUp = (): boolean => kit.data !== '' && isFile(inData('config.conf'));
export function requireSetup(): void {
  if (!isSetUp()) die('this repository is not set up for the factory yet: run /factory:init in Claude Code (or `factory init`)');
}

/** Where BRANCH is checked out in a linked worktree, else OTHERWISE. A worktree made before
 *  WORKTREE_ROOT changed is found where it is. The main checkout never counts. */
export function worktreeFor(branch: string, otherwise: string): string {
  let at = '';
  for (const line of (git(['worktree', 'list', '--porcelain'], kit.repo) ?? '').split('\n')) {
    if (line.startsWith('worktree ')) at = line.slice(9);
    if (line === `branch refs/heads/${branch}`) return realDir(at) === kit.repo ? otherwise : at;
  }
  return otherwise;
}

/** The repository as GitHub names it. */
export const repoOfKey = (key: string): string => key.replace('__', '/');

/** How to tell the user to run a factory command: through the terminal command. */
export const fcmd = (name: string): string => `factory ${name}`;

/** Copies this kit's terminal command to <hub>/bin/factory, a path that stays the same when the
 *  plugin updates. Copied again whenever it differs, so it is never older than the kit. */
export function installHubCommand(): void {
  const target = path.join(kit.hub, 'bin', 'factory');
  const source = fs.readFileSync(inKit('bin', 'factory'), 'utf8');
  if (readText(target) === source) return;
  try { writeAtomic(target, source); fs.chmodSync(target, 0o755); } catch { die(`could not write ${target}`); }
  log(`terminal command: ${target}`);
}

/** The plugin's version, plus the commit (and -dirty) when the kit is a git checkout of its own. */
export function kitVersion(): string {
  const version = readJson<{ version?: string }>(inKit('.claude-plugin', 'plugin.json'))?.version || '0.0.0';
  const top = git(['rev-parse', '--show-toplevel'], kit.dir);
  const commit = top && realDir(top) === kit.dir ? git(['rev-parse', '--short', 'HEAD'], kit.dir) : null;
  if (!commit) return version;
  return `${version}+${commit}${git(['status', '--porcelain'], kit.dir) ? '-dirty' : ''}`;
}

/** This repository's override in <data>/REL if present, else the kit's: prompts, permissions,
 *  templates and reviewers can be tuned for one repository without touching the kit. */
export function kitFile(rel: string): string {
  return kit.data && isFile(inData(rel)) ? inData(rel) : inKit(rel);
}

/** Creates this repository's data folders and registers this checkout. */
export function ensureDataDirs(): void {
  if (!kit.data) die('no repository to keep data for');
  for (const d of ['runs', 'bugs', 'history', 'docs/specs', 'docs/plans', 'docs/bugs', 'prompts', 'settings', 'templates']) {
    fs.mkdirSync(inData(d), { recursive: true });
  }
  if (kit.worktrees) fs.mkdirSync(kit.worktrees, { recursive: true });
  const have = readText(inData('checkout'))?.trim();
  if (have !== kit.repo && (!have || !fs.existsSync(path.join(have, '.git')) || process.env['FACTORY_RELINK'] === '1')) {
    writeAtomic(inData('checkout'), kit.repo + '\n');
  }
}

/** A .gitignore of "*" inside DIR hides it from git without touching any tracked file. */
export function makeSelfIgnoring(dir: string): void {
  const f = path.join(dir, '.gitignore');
  if (!isFileIn(f)) writeIn(f, '# created by the local factory: everything here stays out of git\n*\n');
}

export const defaultBaseBranch = (): string =>
  (git(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']) ?? '').replace(/^origin\//, '') || 'main';

/** Installs a worktree's dependencies (SETUP_CMD, else from the lockfile); its output goes to LOG. */
export async function installDeps(worktree: string, logFile: string, setup: string, env: Record<string, string> = {}): Promise<{ command: string; ok: boolean }> {
  const has = (f: string): boolean => isFileIn(path.join(worktree, f));
  const command = setup
    || (has('pnpm-lock.yaml') ? 'pnpm install --frozen-lockfile'
      : has('yarn.lock') ? 'yarn install --immutable || yarn install --frozen-lockfile'
        : has('bun.lockb') || has('bun.lock') ? 'bun install --frozen-lockfile'
          : has('package-lock.json') ? 'npm ci'
            : has('package.json') ? 'npm install' : '');
  return { command, ok: !command || await runLong('bash', ['-c', command], { cwd: worktree, stdout: logFile, env }) === 0 };
}
/** Whether one of these files says which dependencies there are: a manifest or a lockfile. */
export const namesDependencies = (files: readonly string[]): boolean =>
  files.some((f) => /^(package\.json|.*-lock\.(json|yaml)|yarn\.lock|bun\.lockb?)$/.test(path.basename(f)));
/** Next to the worktree of an issue: the base commit, for the moment in which a run asks whether the app
 *  starts without the change. */
export const baseWorktree = (worktree: string): string => `${worktree}-base`;
export const dropBaseWorktree = (worktree: string): void => dropWorktree(baseWorktree(worktree), baseFrom(worktree));
/** The other one next to it: a copy of the code in which a run tries and reviews its change (run/side.ts). */
export const sideWorktree = (worktree: string): string => `${worktree}-side`;
export const dropSideWorktree = (worktree: string): void => dropWorktree(sideWorktree(worktree), baseFrom(worktree));
function dropWorktree(dir: string, from: string): void {
  git(['worktree', 'remove', '--force', dir], from);
  if (isDirIn(dir)) { removeIn(dir); git(['worktree', 'prune'], from); }
}
/** The repository that it belongs to: that of the container when the run works in one. */
export const baseFrom = (worktree: string): string => (placeOf(worktree) ? worktree : kit.repo);
export const branchExists = (branch: string): boolean => gitOk(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]);
