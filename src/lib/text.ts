// Text: rendering prompts, scrubbing secrets, the summary of a pull request.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { die, log } from './io.ts';
import { isFile } from './files.ts';
import { kitFile } from './kit.ts';

export const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
export const chomp = (text: string): string => text.replace(/\n+$/, '');
/** The lines of a text; the newline at its end does not start another one. */
export const linesOf = (text: string): string[] => (text === '' ? [] : text.replace(/\n$/, '').split('\n'));
export const oneLine = (text: string): string => text.replace(/[\r\n]/g, ' ').replace(/ {2,}/g, ' ').replace(/^ | $/g, '');
/** What an agent or a reviewer wrote, on one line of at most MAX characters, for a pull request: without
 *  HTML, images or links, and it mentions nobody and no issue ("fixes #12" would close it). */
export function inertLine(text: string, max: number): string {
  const s = [...oneLine(text.replace(/\s+/g, ' '))];
  return (s.length > max ? s.slice(0, max - 3).join('') + '...' : s.join('')).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replace(/([@#]|gh-|:\/\/)(?=[\p{L}\p{N}_])|(!)(?=\[)|(\])(?=\()|(www)(?=\.)/giu, '$&\u200b');
}
/** The first MAX of a list, and how many more there are. */
export const firstFew = (items: readonly string[], max: number): string =>
  items.slice(0, max).join(', ') + (items.length > max ? ` and ${items.length - max} more` : '');
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** A template with each line `{{> NAME}}` replaced by prompts/partials/NAME.md (an override in the
 *  data folder first). Partials do not nest. */
export function withPartials(file: string): string {
  return linesOf(fs.readFileSync(file, 'utf8')).map((line) => {
    if (!line.includes('{{>')) return line;
    const name = /^\s*\{\{> *([a-z0-9-]+) *\}\}\s*$/.exec(line)?.[1];
    if (!name) die(`${file}: a part is named on a line of its own, as {{> name}}, not: ${line}`);
    const part = kitFile(`prompts/partials/${name}.md`);
    if (!isFile(part)) die(`${file} names a part that does not exist: ${name}`);
    return chomp(fs.readFileSync(part, 'utf8'));
  }).join('\n') + '\n';
}

/** Puts the partials in, then replaces each {{KEY}} with its value, in the order of VALUES. */
export function render(file: string, values: Record<string, string | number>): string {
  let text = withPartials(file);
  for (const [k, v] of Object.entries(values)) text = text.replaceAll(`{{${k}}}`, () => String(v));
  return text;
}

/** Everything the runner posts to GitHub goes through this first: agents may have read production
 *  data through the read-only tools, and an issue comment or PR body is far more visible than a log
 *  line. Pattern-based, so it is a net, not a guarantee. */
export function scrubSecrets(text: string, { quiet = false } = {}): string {
  let n = 0;
  const swap = (re: RegExp, by: string): void => {
    text = text.replace(re, (_, keep) => { n++; return by.replace('$1', () => (typeof keep === 'string' ? keep : '')); });
  };
  swap(/-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----/gs, '[REDACTED PRIVATE KEY]');
  // One that was cut: its beginning, and the lines of a key that follow.
  swap(/-----BEGIN [A-Z ]*PRIVATE KEY-----(?:(?:\\[nr]|[\s>|*"',]|\d+[:|])*(?:(?:Proc-Type|DEK-Info|Version|Comment):[^\n]*|[A-Za-z0-9+/=]{16,}))*(?:(?:\\[nr]|[\s>|"'])*[A-Za-z0-9+/=]+(?=[ \t]*(?:\n|$)))?/g, '[REDACTED PRIVATE KEY]');
  swap(/(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[REDACTED AWS KEY]');
  swap(/(?<![A-Za-z0-9])(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/g, '[REDACTED TOKEN]');
  swap(/(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]{20,}/g, '[REDACTED TOKEN]');
  swap(/(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,}/g, '[REDACTED TOKEN]');
  swap(/\b[0-9]{8,12}:[A-Za-z0-9_-]{35}\b/g, '[REDACTED TOKEN]');
  swap(/(?<![A-Za-z0-9])sk-(?:ant-)?[A-Za-z0-9_-]{20,}/g, '[REDACTED TOKEN]');
  swap(/(?<![A-Za-z0-9])[rs]k_live_[A-Za-z0-9]{16,}/g, '[REDACTED TOKEN]');
  swap(/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{35}/g, '[REDACTED TOKEN]');
  swap(/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{20,}/g, '[REDACTED TOKEN]');
  swap(/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36,}\b/g, '[REDACTED TOKEN]');
  swap(/(_authToken\s*=\s*)[^\s"'`$<>{}]{8,}/g, '$1[REDACTED TOKEN]');
  swap(/(\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@"'<>]*:)[^\s@/"'<>`$[]{3,}(?=@)/gi, '$1[REDACTED]');
  swap(/(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[REDACTED JWT]');
  swap(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/-]{16,}=*/g, '$1 [REDACTED]');
  swap(/\b((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)["']?\s*[:=]\s*["']?)(?!\[REDACTED)[^\s"',;]{6,}/gi, '$1[REDACTED]');
  swap(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED EMAIL]');
  if (n && !quiet) log(`  scrubbed ${n} secret-like value(s)`);
  return text;
}

/** Program code and documents, by the end of the name: a value without quotes there is a name or prose. */
export const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kts?|scala|cs|php|swift|c|h|cc|cpp|hpp|m|ex|exs|erl|lua|pl|r|dart|zig|ps1|vue|svelte|html?|s?css|less|sql|proto|graphql|md|mdx|rst)$/i;
const CONFIG_FILE = /(?:\.(?:ya?ml|toml|ini|cfg|conf|config|properties|tfvars|env)|(?:^|\/)\.[^/]*(?:rc|env[^/]*))$/i;
const SECRET_KEY = '(?:password|passwd|passphrase|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)';
/** Values that stand for a password, or are none. */
const NO_SECRET = /^(?:[x*.\-_?]+|null|nil|none|undefined|true|false|yes|no|str|string|text|number|integer|boolean|object|array|optional|required|inherit|write|read|user(?:name)?|pass(?:word|wd)?|pwd|secret|token|key|api[_-]?key|postgres(?:ql)?|mysql|redis|root|admin|guest|test(?:ing)?|dev|local|example|sample|dummy|fake|placeholder|redacted|todo|tbd|(?:change|replace)[-_]?(?:me|this|it).*|(?:your|my|some|the)[-_].*)$/i;
/** KEY gets VALUE, without quotes or with, on a line of its own, as in YAML or an .ini file. */
function assignsSecret(text: string, config: boolean): boolean {
  const line = new RegExp(`^[ \\t]*(?:- +)?["']?([\\w.-]*${SECRET_KEY})["']?[ \\t]*[:=][ \\t]*(["']?)([^\\s"'\`{}$<>()\\[\\],;]{6,})\\2[ \\t]*(?:#.*)?$`, 'gim');
  return [...text.matchAll(line)].some(([, key = '', quote, value = '']) => {
    if (NO_SECRET.test(value) || /^(?:[/~.&*!%|]|[a-z][a-z0-9+.-]*:\/\/|[\w.-]+(?:\/[\w.-]+)+\.\w{1,5}$)/i.test(value)) return false;
    if (!quote && /^[a-z_$][\w$]*(?:\.[a-z_$][\w$]*)+$/i.test(value)) return false;   // a.name.in.code
    const mixed = /[0-9]/.test(value) && /[a-z]/i.test(value) && value.length >= 8;
    return mixed || (config && /(?:pass(?:word|wd|phrase)|pwd|key)$/i.test(key) && !/^[0-9]{1,5}$/.test(value));
  });
}
/** A password in a URL, as in a connection string; not one that says it is an example. */
const urlSecret = (text: string): boolean => [...text.matchAll(/\b[a-z][a-z0-9+.-]{1,20}:\/\/([^\s:/@"'`<>{}$]*):([^\s@/"'`<>{}$%][^\s@/"'`<>{}]{2,})@[\w[]/gi)]
  .some(([, user, password = '']) => password !== user && !NO_SECRET.test(password));

/** Whether source code, a config file or a commit message holds a credential; FILE is the name, where there is one. Stricter
 *  than scrubSecrets, which would take every email address and `token: string` for one: what has the form
 *  of a key or token, a password in a URL, and a value that is given to a name such as password or api_key.
 *  A net too, not a guarantee. */
export function looksSecret(text: string, file = ''): boolean {
  const count = (t: string): number => t.match(/\[REDACTED (?:PRIVATE KEY|AWS KEY|TOKEN|JWT)\]/g)?.length ?? 0;
  return count(scrubSecrets(text, { quiet: true })) > count(text)
    || /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)
    || /\b(?:Bearer|Basic)\s+(?=\S*[0-9])[A-Za-z0-9._~+/-]{20,}/.test(text)
    || urlSecret(text)
    || (!SOURCE_FILE.test(file) && assignsSecret(text, CONFIG_FILE.test(file)))
    || new RegExp(`${SECRET_KEY}["']?\\s*(?::=|=>|[:=])\\s*(["'\`])(?=[^"'\`]*[0-9])(?=[^"'\`]*[A-Za-z])[^\\s"'\`{}$<>]{8,}\\1`, 'i').test(text)
    || new RegExp(`^\\s*(?:export\\s+)?[A-Z0-9_]*${SECRET_KEY}[A-Z0-9_]*=(?=\\S*[0-9])[^\\s"'{}$<>()]{8,}\\s*$`, 'im').test(text);
}

/** Text of an agent must not be able to forge the runner's machine-readable lines or close a marker
 *  block early. Also scrubbed, before it is cut to about 20000 characters: a part of a secret is not known as one. */
export function sanitizeAgentText(text: string): string {
  let size = 0;
  const kept = linesOf(scrubSecrets(text)).filter((l) => !/^(FACTORY_[A-Z]+:|PROVE_TEST:|REPRODUCE:|<!-- \/?factory-)/.test(l)).filter((l) => {
    if (size + l.length >= 20000) return false;
    size += l.length + 1;
    return true;
  });
  return chomp(kept.join('\n'));
}

/** The code fence that is open after LINE; FENCE: the one that was open before it, or ''. A line of
 *  backticks that holds more of them later is code in a sentence and opens none. */
export function fenceAfter(line: string, fence: string): string {
  const [, mark = '', rest = ''] = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
  if (!mark) return fence;
  if (fence) return mark.startsWith(fence) && !rest.trim() ? '' : fence;
  return mark.startsWith('`') && rest.includes('`') ? '' : mark;
}

/** Conventional Commits title: keeps one the human already wrote. */
export const conventionalTitle = (type: 'feat' | 'fix', title: string): string =>
  /^[a-z][^]*: /i.test(title) ? title : `${type}: ${title}`;

// --- blocks in an agent's reply -------------------------------------------------
// The last complete block wins (agents redraft).
const blocks = (name: string): RegExp => new RegExp(`^FACTORY_${name}: begin[ \\t]*\\r?\\n([^]*?)^FACTORY_${name}: end[ \\t]*\\r?(?:\\n|$(?![^]))`, 'gm');
export type ReplyBlock = 'SUMMARY' | 'QUESTION' | 'MISSING';
export const replyBlock = (name: ReplyBlock, reply: string): string => [...reply.matchAll(blocks(name))].at(-1)?.[1] ?? '';
export const withoutBlock = (name: ReplyBlock, reply: string): string => reply.replace(blocks(name), '');

/** The last complete fenced json block, and the reply without it; '' and all of the reply without one. */
function jsonBlock(reply: string): { block: string; rest: string } {
  const lines = reply.split('\n');
  let last: [begin: number, end: number] | null = null;
  let open = -1;
  for (const [i, l] of lines.entries()) {
    if (/^```json\s*$/.test(l)) open = i;
    else if (open >= 0 && /^```\s*$/.test(l)) { last = [open, i]; open = -1; }
  }
  if (!last) return { block: '', rest: reply };
  const [begin, end] = last;
  return { block: lines.slice(begin + 1, end).join('\n'), rest: [...lines.slice(0, begin), ...lines.slice(end + 1)].join('\n') };
}
export const lastJsonBlock = (reply: string): string => jsonBlock(reply).block;
export const withoutJsonBlock = (reply: string): string => jsonBlock(reply).rest;

// --- the PR summary -----------------------------------------------------------
// The verifier ends its reply with a summary for the human reviewer, in a fixed shape
// (FACTORY_SUMMARY). The runner puts what it builds from it between the region markers of the PR
// body, and rebuilds that region after every review round.
export const PR_REGION: readonly [string, string] = ['<!-- factory-summary:begin -->', '<!-- factory-summary:end -->'];

/** The first line, cut at a word boundary with an ellipsis. */
export function shorten(text: string, limit: number): string {
  const s = [...(text.split('\n')[0] ?? '').replace(/\s+/g, ' ').trim()];
  if (s.length <= limit) return s.join('');
  const cut = s.slice(0, limit - 1).join('');
  return (/\s/.test(cut) ? cut.replace(/\s+\S*$/, '') : cut) + '…';
}
/** The TITLE line of a summary, without a Conventional Commits type. */
export function summaryTitle(block: string): string {
  const title = /^TITLE:[ \t]*(.*)$/m.exec(block)?.[1] ?? '';
  return shorten(title.replace(/^[a-z]+(\([^)]*\))?!?:\s+/, ''), 72);
}
/** The text under the heading NAME, up to the next heading, without blank lines around it. Headings
 *  of any level, or a line that is only **NAME**; case and a trailing colon are ignored. */
export function summarySection(name: string, block: string): string {
  const key = (s: string): string => s.replace(/^[ \t]*#+[ \t]*/, '').replaceAll('**', '').replace(/[ \t:]+$/, '').trimStart().toLowerCase();
  let on = false;
  const found: string[] = [];
  for (const l of linesOf(block)) {
    if (/^[ \t]*#+[ \t]/.test(l) || /^[ \t]*\*\*[^*]+\*\*:?[ \t]*$/.test(l)) on = key(l) === name.toLowerCase();
    else if (on) found.push(l);
  }
  return trimBlankLines(found).join('\n');
}
export function trimBlankLines(lines: readonly string[]): string[] {
  const first = lines.findIndex((l) => l.trim());
  return first < 0 ? [] : lines.slice(first, lines.findLastIndex((l) => l.trim()) + 1);
}
/** The items of a list as "- item" lines, each at most 400 characters; an indented line continues
 *  the one before. Past MAX, one last line says how many more there are and where. */
export function bullets(text: string, max: number, where: string): string {
  const items: string[] = [];
  let open = false;
  for (const l of linesOf(text)) {
    const item = /^[ \t]*(?:[-*+]|[0-9]+[.)])[ \t]+(.*)$/s.exec(l);
    if (item) { items.push(item[1]!); open = true; }
    else if (open && /^[ \t]+[^ \t]/.test(l)) items[items.length - 1] += ' ' + l.trimStart();
    else open = false;
  }
  const kept = items.filter((i) => i !== '');
  return [...kept.slice(0, max).map((i) => `- ${shorten(i, 400)}`), ...(kept.length > max ? [`- ... ${kept.length - max} more: ${where}`] : [])].join('\n');
}
/** BODY with the text between the region markers, and the markers, replaced; null without a region. */
export function replaceRegion(body: string, region: string): string | null {
  const b = body.indexOf(PR_REGION[0]);
  const e = body.indexOf(PR_REGION[1]);
  return b < 0 || e < b ? null : body.slice(0, b) + region + body.slice(e + PR_REGION[1].length);
}

/** The heading of what is still open. That section is the first of the region, or it is not there. */
export const STILL_OPEN = '## Still open';
/** That section in the description BODY of a pull request, with its heading; '' without one. No other line in it
 *  begins a heading: what models wrote is quoted, or one line of a list. */
export function stillOpenIn(body: string): string {
  const text = body.replaceAll('\r\n', '\n');   // as GitHub gives one that was edited there
  const b = text.indexOf(PR_REGION[0]);
  const e = text.indexOf(PR_REGION[1]);
  const region = b < 0 || e < b ? '' : text.slice(b + PR_REGION[0].length, e).trimStart();
  return region.startsWith(`${STILL_OPEN}\n`) ? chomp(region.split(/\n(?=## )/)[0]!) : '';
}

/** What the AI review leaves open is in a region of its own at the top, which a round of the factory does not write. */
export const AI_REGION: readonly [string, string] = ['<!-- factory-ai-review:begin -->', '<!-- factory-ai-review:end -->'];
// No text of an agent has a line that begins with a marker (sanitizeAgentText).
const AI_PART = new RegExp(`^${AI_REGION[0]}\\r?\\n([^]*?)^${AI_REGION[1]}`, 'm');
/** The section in it, with its heading; '' when nothing is open there. */
export const aiOpenIn = (body: string): string => (AI_PART.exec(body)?.[1] ?? '').replaceAll('\r\n', '\n').trim();
/** BODY with this SECTION in that region; '' empties it, and does not add one. */
export function withAiOpen(body: string, section: string): string {
  if (!section && !AI_PART.test(body)) return body;
  const region = `${AI_REGION[0]}\n${section && `${section}\n`}${AI_REGION[1]}`;
  return AI_PART.test(body) ? body.replace(AI_PART, () => region) : `${region}\n\n${body}`;
}

/** A collapsed block; the empty lines keep markdown inside it working. */
export const detailsBlock = (summary: string, body: string): string => `<details><summary>${summary}</summary>\n\n${body}\n\n</details>`;
/** Text as a markdown quote, so that no line of it passes for one of the kit's own. */
export const quote = (text: string): string => text.split('\n').map((l) => (l === '' ? '>' : `> ${l}`)).join('\n');
/** A code block that TEXT cannot leave: its fence is longer than any in it. The middle of a long text is left
 *  out, so that it fits in a prompt and in a comment on GitHub. */
export function fence(text: string, language = '', max = 10_000): string {
  const cut = text.length - max;
  const shown = cut <= 0 ? text : `${text.slice(0, Math.floor(max / 3))}\n[... ${cut} characters left out ...]\n${text.slice(-Math.ceil(max * 2 / 3))}`;
  const mark = '`'.repeat(Math.max(2, ...[...shown.matchAll(/`{3,}/g)].map((m) => m[0].length)) + 1);
  return `${mark}${language}\n${shown}\n${mark}`;
}
/** Without the control characters that a terminal would obey; tab and newline stay. */
export const cleanControls = (text: string): string => text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
