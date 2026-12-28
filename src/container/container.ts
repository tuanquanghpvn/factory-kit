// The container of a run (RUN_IN=container): made, used and removed. This process, the dispatcher, stays
// outside. It keeps the GitHub token, git push, the labels and the pull request, and it alone talks to the
// engine. In the container works everything that runs code of the repository, and every agent.
//
// In there: the worktree, at the same path as here and the only folder that is shared; a git repository of
// its own (git.ts); copies of the kit, of superpowers and of the settings, which belong to root while
// everything runs as this user. No GitHub token, nothing else of the hub, no other worktree, no engine.
// Its network leads to a proxy (proxy.cjs) and nowhere else.
//
// Nothing is left of it when this process is killed: the container ends with its standard input, which this
// process holds. What the engine keeps then (a network) the next run removes.
import { randomBytes } from 'node:crypto';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config, envText } from '../lib/config.ts';
import { names, readText, remove, tempDir } from '../lib/files.ts';
import { log, sleepSync } from '../lib/io.ts';
import { inKit, kit } from '../lib/kit.ts';
import { exitCode, run, sleep, splitLimited, workElsewhere, type Elsewhere, type StartOptions, type Turned } from '../lib/proc.ts';
import { superpowers } from '../lib/superpowers.ts';
import { sha256 } from '../lib/text.ts';
import { bringHead, bringTree, folderThere, headHere, headThere, sendCommits, sendRepository, sendTree, settleIndex } from './git.ts';
import { gitFileIntact, gitFolderOf, markContained, mendGitFile, readsCommits, spellingsOfGit } from './own-git.ts';
import { allowedHosts, signInNames } from './settings.ts';

const LABEL = 'factory-kit.run';
const HOME = '/tmp/factory-home';
const HUB = '/etc/factory-hub';
const PROXY = 'factory-proxy';
const INSIDE = inKit('src', 'container', 'inside.cjs');

export interface Wanted {
  id: string;           // of the run: part of the container's name
  job: string;          // what no two work on at a time: what an earlier one left behind is removed
  worktree: string; branch: string;   // '': on no branch
  bases: string[];      // branches of origin that it needs
  fresh: boolean;       // the worktree was made without its files
  logs: string;         // a folder for what the engine and the proxy print
}
interface Box extends Wanted {
  name: string;
  children: ChildProcess[];
  head: string;       // the commit that both repositories have
  working: number;    // programs that run in there now
  stale: boolean;     // something ran since HEAD was looked at
  noHead: boolean;    // git has no commit there: its own answers count
  settled: boolean;   // HEAD here is what was checked, and stays
  lost: boolean;
  tampered: boolean;  // the .git file of the worktree was another one
  ending: boolean;    // the run ends for a reason that is known
  count: number;
  timer: NodeJS.Timeout | null;
}
let box: Box | null = null;

const docker = (args: readonly string[], input?: string): { code: number; stdout: string; stderr: string } =>
  run('docker', args, { stderr: 'keep', ...(input === undefined ? {} : { input }) });
const runs = (name: string): boolean => docker(['inspect', '--format', '{{.State.Running}}', name]).stdout.trim() === 'true';

/** A short program in the worktree in there. Every git of the dispatcher leaves out hooks and the settings of
 *  the agent's own user. FROM, TO: files instead of input and output. */
function exec(b: Box, command: readonly string[], { input, from, to, root = false }: { input?: string | Uint8Array; from?: number; to?: number; root?: boolean } = {}): { code: number; stdout: Buffer } {
  const args = ['exec', '-i', ...(root ? ['--user', '0:0', '-w', '/'] : ['-w', b.worktree]), '-e', 'GIT_CONFIG_GLOBAL=/dev/null', '-e', 'GIT_NO_REPLACE_OBJECTS=1',
    b.name, 'sh', '-c', 'umask 022; exec "$@"', 'sh', ...(command[0] === 'git' ? ['git', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...command.slice(1)] : command)];
  const r = spawnSync('docker', args, { maxBuffer: 2 ** 30, stdio: [from ?? (input === undefined ? 'ignore' : 'pipe'), to ?? 'pipe', 'pipe'], ...(input === undefined ? {} : { input }) });
  const code = exitCode(r.status, r.signal);
  if (code !== 0) fs.appendFileSync(path.join(b.logs, 'container.log'), r.stderr ?? '');
  if (code !== 0) look(b);
  return { code, stdout: r.stdout ?? Buffer.alloc(0) };
}
/** After a failure: is it still there? */
function look(b: Box): void { if (!b.lost && !runs(b.name)) b.lost = true; }
const asExec = (b: Box) => (command: readonly string[], options = {}) => exec(b, command, options);

// ---- making it -------------------------------------------------------------------------------------
/** Makes the container for a worktree that git has made here (withoutFiles), and sends everything into it
 *  whose folder is that worktree from now on. The reason when it cannot. */
export async function openContainer(wanted: Wanted): Promise<string> {
  const name = `fkrun-${wanted.id.toLowerCase()}-${randomBytes(3).toString('hex')}`;
  const b: Box = { ...wanted, name, children: [], head: '', working: 0, stale: false, noHead: false, settled: false, lost: false, tampered: false, ending: false, count: 0, timer: null };
  // From now on an agent can write in it, so git here never asks the worktree where its folder is.
  const own = gitFolderOf(b.worktree);
  if (!own || !gitFileIntact(b.worktree)) return `${b.worktree} is no worktree of this repository, or its .git file was changed`;
  markContained(own);
  const job = sha256(`${kit.data}\n${wanted.job}`).slice(0, 16);
  sweep(job);
  fs.mkdirSync(b.logs, { recursive: true });
  box = b;
  let failed = await make(b, job);
  for (let i = 0; !failed && !seesWorktree(b); i++) {
    if (i === 5) { failed = 'the engine does not show it the files of the worktree'; break; }
    discard(b);
    await sleep(500);
    failed = await make(b, job);
  }
  failed ||= fill(b);
  if (failed) { closeContainer(); return failed; }
  b.head = headHere(b.worktree) ?? '';
  // What an agent has committed is safe here within a minute, also when all of this is killed.
  // When that fails, the end of the program says so.
  b.timer = setInterval(() => { try { if (b.working && !b.settled) bring(b); } catch { /* later */ } }, 60_000);
  b.timer.unref();
  workElsewhere(there(b));
  log(`container ${name}: ${config.RUN_IMAGE}, ${config.RUN_CPUS} CPU(s), ${config.RUN_MEMORY} of memory`);
  return '';
}
/** Whether both have the same folder. On macOS an engine can still show the one that was at this path before,
 *  for a moment after it was made again. A new container then sees the right one. */
function seesWorktree(b: Box): boolean {
  const mark = path.join(b.worktree, `.factory-seen-${randomBytes(4).toString('hex')}`);
  fs.writeFileSync(mark, '', { flag: 'wx' });
  exec(b, ['rm', mark]);
  if (!fs.existsSync(mark)) return true;
  remove(mark);
  return false;
}
/** Removes what a killed run of the same job left, and networks that nothing uses. */
function sweep(job: string): void {
  const old = docker(['ps', '-aq', '--filter', `label=${LABEL}=${job}`]).stdout.split('\n').filter(Boolean);
  if (old.length) docker(['rm', '-f', ...old]);
  docker(['network', 'prune', '-f', '--filter', `label=${LABEL}`, '--filter', 'until=10m']);
}

/** Starts one whose standard input this process holds, in a session of its own: a signal to this process
 *  group does not end it. */
function hold(b: Box, args: readonly string[], output: string): void {
  const out = fs.openSync(path.join(b.logs, output), 'a');
  const child = spawn('docker', args, { stdio: ['pipe', out, out], detached: true });
  fs.closeSync(out);
  child.on('error', () => { /* it is looked at below */ });
  child.stdin!.on('error', () => { /* it is gone */ });
  child.unref();
  b.children.push(child);
}
async function make(b: Box, job: string): Promise<string> {
  const label = ['--label', `${LABEL}=${job}`];
  // Nobody but the proxy is on it. "isolated": not even this machine has an address on it.
  const net = docker(['network', 'create', '--internal', '-o', 'com.docker.network.bridge.gateway_mode_ipv4=isolated', ...label, b.name]);
  if (net.code !== 0) return `the engine made no network: ${net.stderr.trim()}`;
  const bare = ['--init', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pull', 'never', ...label];
  const serve = `${fs.readFileSync(inKit('src', 'container', 'proxy.cjs'), 'utf8')}\nserve(process.argv.slice(1));`;
  const proxy = `${b.name}-proxy`;
  const ready = (): number => (readText(path.join(b.logs, 'network.log')) ?? '').split('\n').filter((l) => l.startsWith('ready')).length;
  const before = ready();   // one of this run that is gone has written there too
  const made = docker(['create', '-i', '--rm', ...bare, '--name', proxy, '--user', '65534:65534', '--read-only', '--memory', '256m', '--pids-limit', '64',
    '--network', b.name, '--network-alias', PROXY, '--entrypoint', 'node', config.RUN_IMAGE, '-e', serve, PROXY, ...allowedHosts()]);
  if (made.code !== 0) return `the engine made no proxy: ${made.stderr.trim()}`;
  const out = docker(['network', 'connect', 'bridge', proxy]);
  if (out.code !== 0) return `the proxy got no way out: ${out.stderr.trim()}`;
  hold(b, ['start', '-ai', proxy], 'network.log');

  const at = `http://${PROXY}:3128`;
  const env = { HOME, CLAUDE_CONFIG_DIR: `${HOME}/.claude`, FACTORY_HUB_DIR: HUB, FACTORY_KIT_DIR: kit.dir, LANG: 'C.UTF-8', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    HTTPS_PROXY: at, https_proxy: at, HTTP_PROXY: at, http_proxy: at, NO_PROXY: 'localhost,127.0.0.1,::1', no_proxy: 'localhost,127.0.0.1,::1' };
  const share = (file: string, how = '', to = file): string[] => ['--mount', `type=bind,"src=${file}","dst=${to}"${how}`];
  hold(b, ['run', '-i', '--rm', ...bare, '--name', b.name, '--hostname', 'run', '--user', `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`,
    '--cpus', config.RUN_CPUS, '--memory', config.RUN_MEMORY, '--memory-swap', config.RUN_MEMORY, '--pids-limit', '4096', '--shm-size', '1g',
    '--network', b.name, '--dns', '127.0.0.1',   // no names but the proxy's: a question for another one would leave
    // The .git file can be neither changed nor replaced: it says where git looks for its settings. On macOS .GIT is
    // the same file, though not in there: each spelling is closed.
    ...share(b.worktree), ...spellingsOfGit(b.worktree).flatMap((name) => share(path.join(b.worktree, '.git'), ',readonly', path.join(b.worktree, name))), '-w', '/',
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), '--entrypoint', 'sh', config.RUN_IMAGE, '-c', 'cat > /dev/null'], 'container.log');
  for (let i = 0; i < 150; i++) {
    if (runs(b.name) && ready() > before) return '';
    if (b.children.some((c) => c.exitCode !== null || c.signalCode !== null)) break;
    await sleep(200);
  }
  return `the container did not start: ${tail(b, 'container.log') || tail(b, 'network.log')}`;
}
const tail = (b: Box, file: string): string => (readText(path.join(b.logs, file)) ?? '').trim().split('\n').slice(-3).join(' ').slice(0, 500);

/** What a program of the kit in there finds as the hub: the settings as they are here, and no secret. */
function settingsInside(): string {
  const { NOTIFY_WEBHOOK: _webhook, WORKTREE_ROOT: _root, RUN_IN: _in, ...rest } = config;
  return envText(Object.fromEntries(Object.entries({ ...rest, CLAUDE_BIN: 'claude' }).map(([k, v]) => [k, String(v)])));
}
/** Copies a folder to the same path in there. It belongs to root: an agent cannot change it. */
function copyFolder(b: Box, dir: string, leaveOut: readonly string[] = []): boolean {
  const temp = tempDir('factory-copy');
  const file = path.join(temp, 'copy.tar');
  // COPYFILE_DISABLE: no files of macOS's own beside the real ones.
  const packed = run('tar', ['-c', '-f', file, '-C', dir, ...names(dir).filter((n) => !leaveOut.includes(n)).map((n) => `./${n}`)], { env: { COPYFILE_DISABLE: '1' }, stderr: 'keep' }).code === 0;
  const from = packed ? fs.openSync(file, 'r') : null;
  try {
    return from !== null && exec(b, ['sh', '-c', 'mkdir -p "$1" && tar -x --no-same-owner -f - -C "$1" && chmod -R u=rwX,go=rX "$1"', 'sh', dir], { from, root: true }).code === 0;
  } finally { if (from !== null) fs.closeSync(from); remove(temp); }
}
function fill(b: Box): string {
  const folder = folderThere(b.worktree);
  if (!folder) return `the .git file of ${b.worktree} was changed`;
  const id = process.getuid?.() ?? 1000;
  // Some programs ask who they are. 1777: the repository, and the base worktree of the tester, go beside others.
  const ready = exec(b, ['sh', '-c', `set -e
    grep -q "^[^:]*:[^:]*:$1:" /etc/passwd || echo "factory:x:$1:$2::$3:/bin/sh" >> /etc/passwd
    printf '[safe]\\n\\tdirectory = *\\n' >> /etc/gitconfig
    mkdir -p "$4" "$5" "$6"; chmod 1777 "$5" "$6"; cat > "$4/config.conf"`, 'sh', String(id), String(process.getgid?.() ?? id), HOME, HUB,
    path.dirname(folder), path.dirname(b.worktree)], { root: true, input: settingsInside() });
  if (ready.code !== 0) return `the container could not be prepared: ${tail(b, 'container.log')}`;
  if (!copyFolder(b, kit.dir, ['.git', 'node_modules', 'tests', 'docs'])) return 'the kit could not be copied into the container';
  const sp = pluginOfSuperpowers();
  if (sp && !copyFolder(b, sp, ['.git', 'node_modules', 'tests', 'docs'])) return 'superpowers could not be copied into the container';
  if (exec(b, ['sh', '-c', 'mkdir -p "$1/.claude"', 'sh', HOME]).code !== 0) return 'the container has no home folder';
  return sendRepository(asExec(b), b.worktree, b.branch, b.bases, b.fresh);
}
/** Its plugin folder, or the skills folder of one that was copied by hand. */
function pluginOfSuperpowers(): string {
  const sp = superpowers();
  if (!sp) return '';
  const plugin = path.dirname(sp.skills);
  return fs.existsSync(path.join(plugin, '.claude-plugin', 'plugin.json')) ? plugin : sp.id === 'skills' ? '' : sp.skills;
}
/** The flags with which Claude Code loads it in there, where no plugin is installed. */
export const pluginArgs = (): string[] => {
  const dir = box ? pluginOfSuperpowers() : '';
  return dir ? ['--plugin-dir', dir] : [];
};

// ---- using it --------------------------------------------------------------------------------------
const LEFT_OUT = /^(?:PATH|HOME|TMPDIR|SHELL|USER|GH_.*|GITHUB_.*|DOCKER_.*|FACTORY_ENDS_WITH_CALLER|FACTORY_OUTER_.*|GIT_CONFIG_.*)$/;

const there = (b: Box): Elsewhere => ({
  // The base worktree beside it exists only in there.
  holds: (file) => [b.worktree, `${b.worktree}-base`].some((d) => file === d || file.startsWith(d + '/')),
  exec: (command, input) => { mustRun(b); return exec(b, command, input === undefined ? {} : { input }); },
  takeTree: (tree) => { mustRun(b); return bring(b) && bringTree(asExec(b), tree, b.head); },
  giveTree: (tree) => { mustRun(b); return bring(b) && sendTree(asExec(b), tree, b.head); },
  turn: (command, args, options) => {
    mustRun(b);
    if (command === 'git') lookAtGit(b);
    // The base worktree beside it is only known in there.
    if (command === 'git' && readsCommits(args) && (options.cwd ?? b.worktree).startsWith(b.worktree) && !options.cwd?.startsWith(`${b.worktree}-base`)) {
      if (b.settled || bring(b)) return null;
      // Without a commit in there, HEAD here is of before.
      if (!args.includes('rev-parse') && !args.includes('symbolic-ref')) return null;
    }
    return turned(b, command, args, options);
  },
});
function mustRun(b: Box): void {
  if (b.lost) throw new Error(`the container of this run (${b.name}) has ended: the engine was stopped, or somebody removed it`);
  if (b.tampered && !b.ending) throw new Error('the .git file of the worktree was replaced while the run worked');
}
/** Another .git file than the one that git made stops the run. This process does not follow it, but others would. */
function lookAtGit(b: Box): void {
  if (!b.tampered && !gitFileIntact(b.worktree)) b.tampered = true;
  if (b.tampered) mendGitFile(b.worktree);
  mustRun(b);
}
function turned(b: Box, command: string, args: readonly string[], { cwd = b.worktree, env = {}, container = {} }: Pick<StartOptions, 'cwd' | 'env' | 'container'>): Turned {
  // The time limit stays out here, with its status file. So a program in there can name no process of this machine.
  const { limit, inner } = splitLimited(command, args);
  const [first = '', ...rest] = inner;
  const id = String(++b.count);
  for (const file of container.give ?? []) give(b, file);
  for (const file of container.take ?? []) exec(b, ['sh', '-c', 'mkdir -p "$1" && chmod 1777 "$1" && rm -rf "$2"', 'sh', path.dirname(file), file], { root: true });
  const values = Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined));
  const known = Object.keys(values).filter((k) => !LEFT_OUT.test(k));
  // By name: a value in the arguments would be seen by everyone on this machine.
  const passed = [...known, ...(container.signIn ? signInNames(container.signIn) : [])].flatMap((k) => ['-e', k]);
  const git = first === 'git';
  const program = git ? ['sh', '-c', 'umask 022; exec "$@"', 'sh', 'git', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...rest]
    : ['node', INSIDE, id, first === config.CLAUDE_BIN ? 'claude' : first === process.execPath ? 'node' : first, ...rest];
  const call = ['exec', '-i', '-w', cwd, ...passed, ...(git ? ['-e', 'GIT_CONFIG_GLOBAL=/dev/null', '-e', 'GIT_NO_REPLACE_OBJECTS=1'] : []), b.name, ...program];
  b.working++;
  b.stale = true;
  // Within the time that src/limited.cjs leaves it.
  const grace = limit.length ? '3' : '12';
  const line = git ? ['docker', ...call] : [...limit, process.execPath, inKit('src', 'container', 'outside.cjs'), grace, b.name, id, INSIDE, ...call];
  return { command: line[0]!, args: line.slice(1),
    env: { ...Object.fromEntries(known.map((k) => [k, values[k]!])), ...(values['FACTORY_ENDS_WITH_CALLER'] ? { FACTORY_ENDS_WITH_CALLER: '1' } : {}) },
    after: (code) => {
      b.working--;
      if (code !== 0) look(b);
      if (!b.lost) for (const file of container.take ?? []) take(b, file);
    } };
}
/** A file of this machine at the same path in there, for reading only. */
function give(b: Box, file: string): void {
  const text = fs.readFileSync(file);
  if (exec(b, ['sh', '-c', 'mkdir -p "$(dirname "$1")" && cat > "$1" && chmod 644 "$1"', 'sh', file], { input: text, root: true }).code !== 0) throw new Error(`could not give ${file} to the container`);
}
const MOST = 64 * 2 ** 20;
/** What a program wrote there, if it did. */
function take(b: Box, file: string): void {
  const got = exec(b, ['sh', '-c', `[ -f "$1" ] && exec head -c ${MOST} "$1"`, 'sh', file]);
  if (got.code === 0) fs.writeFileSync(file, got.stdout);
}

/** HEAD of there is HEAD here. False when there is none. */
function bring(b: Box): boolean {
  if (b.lost) return false;
  if (!b.stale) return !b.noHead;
  const head = headThere(asExec(b));
  if (!head) { mustRun(b); return false; }
  b.noHead = !head.sha;
  if (head.sha) {
    if (!bringHead(asExec(b), b.worktree, b.branch, b.head, head)) throw new Error(`the commit ${head.sha.slice(0, 12)} could not be taken from the container`);
    b.head = head.sha;
  }
  b.stale = b.working > 0;
  return !b.noHead;
}

// ---- for the run ------------------------------------------------------------------------------------
export const containerOf = (worktree: string): boolean => box !== null && box.worktree === worktree;
export const containerLost = (): boolean => box?.lost ?? false;
/** Whether the .git file was replaced. The work can be saved from now on: nothing here has followed it. */
export function wasTampered(): boolean { if (box) box.ending = true; return box?.tampered ?? false; }
/** Throws when it ended under the run: what a program in there gave then says nothing about the work. */
export function mustHaveContainer(): void { if (box) { lookAtGit(box); mustRun(box); } }
/** Commits that the prompts name. */
export function giveCommits(commits: readonly string[]): void { if (box && !box.lost) sendCommits(asExec(box), commits, box.head); }
/** The loop has ended: what is pushed is the commit that was judged last, whatever still happens in there. Nothing that
 *  is committed in there after this comes back. */
export function settleCommit(): void { if (box) box.settled = true; }
/** The lock that a killed git leaves behind. */
export function unlockGit(): void { if (box) exec(box, ['sh', '-c', 'rm -f "$(git rev-parse --absolute-git-dir)/index.lock"']); }

function discard(b: Box): void {
  for (const child of b.children) child.stdin?.destroy();
  b.children = [];
  b.lost = false;
  // Both also remove themselves when they end (--rm). Then the engine only says that this is under way, and the network is
  // still in use. The name of the first is part of the other's.
  for (let i = 0; i < 100; i++) {
    docker(['rm', '-f', b.name, `${b.name}-proxy`]);
    if (!docker(['ps', '-aq', '--filter', `name=${b.name}`]).stdout.trim()) break;
    sleepSync(100);
  }
  docker(['network', 'rm', b.name]);
}
/** Brings the last commits and removes everything of it. Never fails. */
export function closeContainer(): void {
  const b = box;
  if (!b) return;
  try { if (!b.settled && !b.lost && b.head && fs.existsSync(b.worktree)) bring(b); } catch (e) { log(`  ${e instanceof Error ? e.message : String(e)}`); }
  if (b.timer) clearInterval(b.timer);
  box = null;
  // The files stay what an agent wrote: from now on nothing here works with them.
  workElsewhere({ holds: there(b).holds, exec: () => ({ code: 1, stdout: Buffer.alloc(0) }), takeTree: () => false, giveTree: () => false,
    turn: (command, args) => (command === 'git' && readsCommits(args) ? null : { command: 'false', args: [], env: {} }) });
  discard(b);
  if (mendGitFile(b.worktree)) log(`  the .git file of ${b.worktree} had been replaced; it is the original again`);
  settleIndex(b.worktree);
  const refused = [...new Set((readText(path.join(b.logs, 'network.log')) ?? '').split('\n').filter((l) => l.startsWith('refused ')).map((l) => l.slice(8)))];
  if (refused.length) log(`the network of the run refused: ${refused.slice(0, 10).join(', ')}${refused.length > 10 ? ` and ${refused.length - 10} more` : ''} (NETWORK_ALLOW allows a host)`);
}
