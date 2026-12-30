// What an issue body holds: marker blocks, the approved hash, tests that may change, templates.
import fs from 'node:fs';
import path from 'node:path';
import { isFactoryAccount } from './accounts.ts';
import { isCheckFile, isManifest } from './checks.ts';
import { config, isTestFile } from './config.ts';
import { isFile } from './files.ts';
import { ghJson, ghMust, me, type Named } from './github.ts';
import { die, log } from './io.ts';
import type { Kind } from './kinds.ts';
import { BLOCK, fcmd, kitFile, LABEL } from './kit.ts';
import { gitOk, requireCommands, succeeds } from './proc.ts';
import { fenceAfter, linesOf, sha256, trimBlankLines } from './text.ts';

type BlockName = keyof typeof BLOCK;
const plainLines = (text: string): string[] => linesOf(text).map((l) => l.replace(/\r$/, ''));

/** The lines between the first begin line and the next end line, without CR; null without the begin
 *  line. `whole`: also null when the end line is missing. */
function blockLines(name: BlockName, body: string, whole: boolean): string[] | null {
  const [begin, end] = BLOCK[name];
  const lines = plainLines(body);
  const from = lines.indexOf(begin);
  if (from < 0) return null;
  const to = lines.indexOf(end, from + 1);
  return to < 0 ? (whole ? null : lines.slice(from + 1)) : lines.slice(from + 1, to);
}
export const block = (name: BlockName, body: string): string => (blockLines(name, body, false) ?? []).join('\n');
export const hasBlock = (name: BlockName, body: string): boolean => blockLines(name, body, true) !== null;

/** Pins what the human approved: spec + plan for a feature, the bug report for a bug, the task contract, and the list of existing tests that may change. Any later edit to those blocks in the
 *  issue body changes it, and the runner refuses the issue. (An issue without a contract or a tests
 *  block hashes exactly as before those existed.) */
export function contentHash(kind: Kind, body: string): string {
  const text = (name: BlockName): string => (blockLines(name, body, false) ?? []).map((l) => l + '\n').join('');
  let all = kind !== 'feature' ? text(kind) : `${text('spec')}\n--factory-plan--\n${text('plan')}`;
  for (const name of ['contract', 'tests'] as const) if (hasBlock(name, body)) all += `\n--factory-${name}--\n${text(name)}`;
  return sha256(all);
}

// ---- existing tests the approved issue allows to change ---------------------
// With TESTS_ARE_LOAD_BEARING=true no run may modify, rename or delete an existing test file, except
// the ones listed in the issue's tests block, which the human approved with the spec (or bug report)
// and which the hash pins:
//   - `path/to/file.test.ts`: why it changes
// One line per file; the reason says how far the change may go.
export interface TestChange { path: string; reason: string }

/** The entries, and the lines that are neither empty nor an entry. */
export function parseTestChanges(text: string): { changes: TestChange[]; problems: string[] } {
  const changes: TestChange[] = [];
  const problems: string[] = [];
  for (const l of plainLines(text)) {
    if (!l.trim()) continue;
    const m = /^- `([^`]+)`: (.*)$/.exec(l);
    if (!m) problems.push(`not an entry: ${l}`);
    else if (!m[2]!.trim()) problems.push(`no reason: ${l}`);
    else changes.push({ path: m[1]!, reason: m[2]! });
  }
  return { changes, problems };
}
/** A path the list may name: relative, of a test file or of one that decides the checks. */
export function validTestChangePath(p: string): boolean {
  if (!p || p.startsWith('/') || p.startsWith('.git/') || p.includes('..') || p.includes(' ') || p.startsWith(`${config.CONTEXT_DIR}/`)) return false;
  return isTestFile(p) || isCheckFile(p) || isManifest(p);
}
const testLines = (changes: readonly TestChange[]): string => changes.map((c) => `- \`${c.path}\`: ${c.reason}`).join('\n');
/** The issue section; '' when there are none. */
export const testChangesBlock = (changes: readonly TestChange[]): string => (changes.length ? `## Tests that may change

The human approved changing or deleting these existing tests, for the stated reasons
only. Every other existing test stays locked.

${BLOCK.tests[0]}
${testLines(changes)}
${BLOCK.tests[1]}` : '');
/** The human line(s). */
export const testsForPeople = (changes: readonly TestChange[]): string => (changes.length
  ? `**Existing tests that may change:**\n\n${testLines(changes)}`
  : '**Existing tests that may change:** none; every existing test stays locked.');
/** The tests section goes where the template has {{TESTS}} (already filled); a template without it
 *  gets the section at the end. */
export const addTestChanges = (body: string, section: string): string =>
  (!section || linesOf(body).includes(BLOCK.tests[0]) ? body : `${body}\n${section}\n`);

/** --test-change "PATH: REASON": ends the command unless it names an existing file on BASE
 *  (origin/BASE when fetched). */
export function checkTestChange(entry: string, base: string): TestChange {
  const at = entry.indexOf(': ');
  if (at < 0) die(`--test-change needs "PATH: REASON", got: ${entry}`);
  const change = { path: entry.slice(0, at), reason: entry.slice(at + 2) };
  const p = change.path;
  if (!validTestChangePath(p)) die(`--test-change ${p}: not a relative test file path (TEST_FILE_REGEX) nor a file that configures the checks (CHECK_GLOBS), or in a local-only folder`);
  if (!change.reason.trim()) die(`--test-change ${p}: the reason is empty`);
  if (/<!--|[`\n]/.test(change.reason)) die(`--test-change ${p}: the reason must be one line, without backticks or <!--`);
  const ref = gitOk(['rev-parse', '-q', '--verify', `origin/${base}^{commit}`]) ? `origin/${base}` : base;
  if (!gitOk(['cat-file', '-e', `${ref}:${p}`])) die(`--test-change ${p}: not a file on ${ref}`);
  return change;
}

// ---- sections of a markdown text --------------------------------------------------
/** The body of the first heading (level 2 or deeper) whose text equals NAME, ignoring case; it ends
 *  at the next heading of the same or a higher level. Lines inside a code fence never start or end a
 *  section. Trimmed; '' also for a body of only <!-- ... --> lines. */
export function mdSection(name: string, markdown: string): string {
  let fence = '';
  let level = 0;   // of the section, once it began
  const body: string[] = [];
  for (const l of linesOf(markdown.replaceAll('\r', ''))) {
    const inFence = fence !== '';
    fence = fenceAfter(l, fence);
    const heading = inFence || fence ? null : /^(#+)([ \t].*)$/.exec(l);
    if (heading) {
      if (level && heading[1]!.length <= level) break;
      if (!level && heading[1]!.length >= 2 && heading[2]!.trim().toLowerCase() === name.trim().toLowerCase()) { level = heading[1]!.length; continue; }
    }
    if (level) body.push(l);
  }
  return body.some((l) => l.trim() && !/^\s*<!--.*-->\s*$/.test(l)) ? trimBlankLines(body).join('\n') : '';
}
/** The parts of a root cause report a person decides on, in order, each under a bold label; empty
 *  sections are left out. '' without a root cause. */
export function rootcauseSummary(report: string): string {
  if (!mdSection('Root cause', report)) return '';
  return ['Root cause', 'Proposed fix', 'Files to change', 'Open questions']
    .flatMap((label) => { const body = mdSection(label, report); return body ? [`**${label}**\n${body}\n`] : []; }).join('\n');
}
/** The reason when its first paragraph is one short plain line, else a fixed sentence (the full
 *  reason follows below the headline). */
export function handbackHeadline(reason: string): string {
  const lines = linesOf(reason.replaceAll('\r', ''));
  const from = lines.findIndex((l) => l.trim());
  const first = from >= 0 && !lines[from + 1]?.trim() ? lines[from]!.trim() : '';
  const plain = first && first.length <= 300 && !first.includes('```') && !/^[-#|>]|:$/.test(first);
  return plain ? first : 'It stopped and needs you; the reason is below.';
}

// ---- factory markers in what people and agents write --------------------------------
const MARKER = /<!-- \/?factory-/;
/** The text without lines holding a factory marker comment. */
export const stripMarkerLines = (text: string): string => linesOf(text).filter((l) => !MARKER.test(l)).join('\n');
/** What is wrong with a text that holds a factory marker comment; '' when there is none. */
export const markerProblem = (what: string, text: string): string =>
  (MARKER.test(text) ? `${what} contains a factory marker comment; remove it first` : '');
export function refuseMarkers(what: string, text: string): void {
  const problem = markerProblem(what, text);
  if (problem) die(problem);
}

// ---- making an issue -----------------------------------------------------------------
export const handoffField = (key: string, handoff: string): string =>
  linesOf(handoff).find((l) => l.startsWith(`${key}: `))?.slice(key.length + 2) ?? '';

/** Absolute path of an existing file (the current folder first, then ROOT). */
export function existingFile(file: string, root: string): string {
  const f = [path.resolve(file), path.resolve(root, file)].find(isFile);
  if (!f) die(`no such file: ${file}`);
  return path.join(fs.realpathSync(path.dirname(f)), path.basename(f));
}
/** A text without CR, and with a newline at the end. */
export function asDocText(written: string): string {
  const text = written.replaceAll('\r', '');
  return text.endsWith('\n') ? text : text + '\n';
}
export const docText = (file: string): string => asDocText(fs.readFileSync(file, 'utf8'));

/** templates/NAME (or this repository's override), after checking that it has each block placeholder
 *  (a line `{{BLOCK}}`, exactly once) and no factory marker of its own: the markers and the hash
 *  come only from the placeholders. */
export function readIssueTemplate(name: string, blocks: readonly string[]): { text: string } | { problem: string } {
  const f = kitFile(`templates/${name}`);
  if (!isFile(f)) return { problem: `template not found: templates/${name}` };
  const text = fs.readFileSync(f, 'utf8');
  if (MARKER.test(text)) return { problem: `${f} contains a factory marker comment; use the {{...}} placeholders instead` };
  for (const b of blocks) {
    if (linesOf(text).filter((l) => l.trimEnd() === `{{${b}}}`).length !== 1) return { problem: `${f} must contain the line {{${b}}} exactly once` };
  }
  return { text };
}
/** Replaces each {{KEY}} in one pass, so text inside a value is never expanded again. One-line
 *  values have | escaped (they may sit in a table cell); unknown placeholders stay as they are. */
export const fillTemplate = (template: string, values: Record<string, string>): string =>
  template.replace(/\{\{([A-Z_]+)\}\}/g, (all, k: string) => {
    const v = values[k];
    return v === undefined ? all : v.includes('\n') ? v : v.replaceAll('|', '\\|');
  });

/** The same with the part for people, which must not get lost: a template without the line {{OVERVIEW}} gets it at the top. */
export function fillIssue(template: string, overview: string, values: Record<string, string>): string {
  if (!overview || linesOf(template).some((l) => l.trimEnd() === '{{OVERVIEW}}')) return fillTemplate(template, { ...values, OVERVIEW: overview });
  return `${overview}\n\n${fillTemplate(template, { ...values, OVERVIEW: '' })}`;
}

/** Fills in the content hash and checks the size. */
export function finishedBody(body: string, kind: Kind): { body: string } | { problem: string } {
  const lines = body.split('\n');
  const at = lines.indexOf('content_sha256: PENDING', Math.max(lines.indexOf(BLOCK.handoff[0]), 0));
  if (at >= 0 && lines.includes(BLOCK.handoff[0])) lines[at] = `content_sha256: ${contentHash(kind, body)}`;
  const done = lines.join('\n');
  const size = Buffer.byteLength(done);
  if (size > 65000) return { problem: `issue body is ${size} bytes; GitHub allows 65536. Split the work into smaller issues.` };
  return { body: done };
}
/** The finished body; ends the command when there is a problem. */
export function finishIssueBody(body: string, kind: Kind): string {
  const finished = finishedBody(body, kind);
  return 'problem' in finished ? die(finished.problem) : finished.body;
}

/** Creates the issue, and queues it unless ON_HOLD. The factory's own account queues none: the label that
 *  does is the approval, which a person gives. Its URL. */
export function createIssue(title: string, bodyFile: string, kind: Kind, onHold: boolean): string {
  requireCommands('gh');
  if (!succeeds('gh', ['auth', 'status'])) die('gh is not authenticated (gh auth login)');
  const have = ghJson<Named[]>(['label', 'list', '--limit', '200', '--json', 'name'])?.map((l) => l.name) ?? [];
  if (![LABEL.ready, LABEL[kind]].every((l) => have.includes(l))) die(`factory labels are missing; run ${fcmd('init')} --labels first`);
  const own = config.FACTORY_ACCOUNT !== '' && isFactoryAccount(me());
  const hold = onHold || own;
  const url = ghMust(['issue', 'create', '--title', title, '--body-file', bodyFile, '--label', LABEL[kind], ...(hold ? [] : ['--label', LABEL.ready])]).trim();
  const n = path.basename(url);
  if (own) {
    log(`created, waiting for approval: ${url}`);
    log(`the factory's own account (FACTORY_ACCOUNT) created it, so someone in ALLOWED_AUTHORS approves it by putting ${LABEL.ready} on it`);
  } else if (hold) {
    log(`created (not queued): ${url}`);
    log(`queue it later with: gh issue edit ${n} --add-label ${LABEL.ready}`);
  } else {
    log(`created and queued: ${url}`);
    log(`run it with: ${fcmd('run')} ${n}`);
  }
  return url;
}
