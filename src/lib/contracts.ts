// Task contracts: parse, validate and print the fenced ```yaml task lists in plan documents.
//
// The format is software-factory's (github.com/PaddyMc/software-factory): a plan document holds a
// fenced yaml list of mappings with eight required keys, so a plan written for one factory works in
// the other. factory-kit also understands three optional keys (scope, invariants, edge_cases); any
// other key is a warning, not an error.
//
// The YAML read here is a small, safe subset, enough for contracts: a list of mappings whose values
// are plain, 'single' or "double" quoted scalars, [flow, lists] on one line, or block lists of
// scalars. Anything else is reported with its line, never guessed.
import { existsSync, readFileSync } from 'node:fs';

export interface Contract {
  id: string; goal: string; spec_refs: string[]; depends_on: string[]; non_goals: string[];
  acceptance: string[]; verification: string[]; risk: string;
  scope?: string[]; invariants?: string[]; edge_cases?: string[];
}
type Key = keyof Contract;
type Value = string | string[];
/** A contract as written: any of the keys, with text where a list belongs and the other way round. */
export type Fields = Partial<Record<Key, Value>>;

const REQUIRED = ['id', 'goal', 'spec_refs', 'depends_on', 'non_goals', 'acceptance', 'verification', 'risk'] as const satisfies readonly Key[];
const KEYS: readonly Key[] = [...REQUIRED, 'scope', 'invariants', 'edge_cases'];
const TEXTS: readonly Key[] = ['id', 'goal', 'risk'];
const LISTS = KEYS.filter((k) => !TEXTS.includes(k));
const RISKS = ['low', 'medium', 'high'];
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*-t\d{2}[a-z]?$/;
const PLACEHOLDER = /\b(TODO|TBD|FIXME|XXX)\b|<[A-Z_ ]+>/;
// Verification commands run unattended in the worktree: nothing that reaches outside it.
const REFUSED = [/\bsudo\b/, /(^|[\s;&|(])gh(\s|$)/, /\bgit\s+push\b/, /\bcurl\b/, /\bwget\b/,
  /\bterraform\s+(apply|destroy)\b/, /\bkubectl\b/, /\bdocker\s+push\b/, /\bssh\b/, /\bscp\b/];

export const reachesOutside = (command: string): boolean => REFUSED.some((re) => re.test(command));

// ---- reading the YAML ----------------------------------------------------------------
class YamlError extends Error {
  constructor(line: number, message: string) { super(`line ${line}: ${message}`); }
}

/** Without its comment: a # outside quotes, at the start or after whitespace. */
function stripComment(s: string): string {
  let quote = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quote) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) { if (quote === "'" && s[i + 1] === "'") i++; else quote = ''; }
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(s[i - 1]!))) return s.slice(0, i).trimEnd();
  }
  return s.trimEnd();
}

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', '"': '"', '\\': '\\', '/': '/' };
function scalar(raw: string, line: number): string {
  const s = raw.trim();
  const quote = s[0];
  if (quote !== '"' && quote !== "'") {
    if (/^[{&*!]/.test(s)) throw new YamlError(line, `unsupported YAML: ${s}`);
    return s;
  }
  let text = '';
  let i = 1;
  for (; i < s.length; i++) {
    const c = s[i]!;
    if (c === '\\' && quote === '"') { const e = s[++i]; text += e === undefined ? '' : ESCAPES[e] ?? '\\' + e; }
    else if (c !== quote) text += c;
    else if (quote === "'" && s[i + 1] === "'") { text += c; i++; }
    else break;
  }
  if (i >= s.length) throw new YamlError(line, `unterminated ${quote === '"' ? 'double' : 'single'}-quoted string`);
  const rest = s.slice(i + 1).trim();
  if (rest) throw new YamlError(line, `text after a quoted string: ${rest}`);
  return text;
}

function flowList(raw: string, line: number): string[] {
  if (!raw.endsWith(']')) throw new YamlError(line, 'a [flow, list] must end on the same line');
  const body = raw.slice(1, -1);
  const items: string[] = [];
  let item = '';
  let quote = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (quote) {
      item += c;
      if (c === '\\' && quote === '"') item += body[++i] ?? '';
      else if (c === quote) { if (quote === "'" && body[i + 1] === "'") item += body[++i]!; else quote = ''; }
    } else if (c === '[' || c === '{') throw new YamlError(line, 'nested lists or mappings are not supported in a contract');
    else if (c === ',') { items.push(item); item = ''; }
    else { if (c === '"' || c === "'") quote = c; item += c; }
  }
  if (quote) throw new YamlError(line, 'unterminated string in a [flow, list]');
  if (item.trim() !== '' || items.length) items.push(item);
  return items.map((x) => {
    if (x.trim() === '') throw new YamlError(line, 'empty item in a [flow, list]');
    return scalar(x, line);
  });
}

const indentOf = (s: string): number => /^ */.exec(s)![0].length;
interface Line { n: number; raw: string }
/** The text of a | or > block scalar whose header is at INDEX: the lines indented deeper than its
 *  parent. Without its last newline. Also the index of the first line after it. */
function blockScalar(lines: readonly Line[], index: number, parentIndent: number, header: string): { text: string; next: number } {
  const style = /^([|>])[-+]?\s*$/.exec(header)?.[1];
  if (!style) throw new YamlError(lines[index]!.n, `unsupported block scalar header: ${header}`);
  const body: string[] = [];
  let indent = -1;
  let next = index + 1;
  for (; next < lines.length; next++) {
    const { n, raw } = lines[next]!;
    if (raw.trim() === '') { body.push(''); continue; }
    const own = indentOf(raw);
    if (own <= parentIndent) break;
    if (indent < 0) indent = own;
    if (own < indent) throw new YamlError(n, "a block scalar's lines must be indented alike");
    body.push(raw.slice(indent));
  }
  while (body.at(-1) === '') { body.pop(); next--; }
  const text = body.join('\n');
  return { text: style === '|' ? text : text.split(/\n{2,}/).map((p) => p.replaceAll('\n', ' ')).join('\n'), next };
}

interface Item { line: number; values: Map<string, Value> }
/** The mappings of a list; `firstLine` is where the text starts in its document. */
function parseItems(text: string, firstLine = 1): Item[] {
  const lines = text.split('\n').map((l, i): Line => ({ n: firstLine + i, raw: l.replace(/\r$/, '') }));
  const items: Item[] = [];
  let itemIndent = -1;
  let keyIndent = -1;
  let list: { key: string; values: string[]; indent: number } | null = null;   // the block list that is open
  for (let i = 0; i < lines.length; i++) {
    const { n, raw } = lines[i]!;
    if (/^\s*\t/.test(raw)) throw new YamlError(n, 'indent with spaces, not tabs');
    const line = stripComment(raw);
    if (line.trim() === '' || line.trim() === '---') continue;
    const indent = indentOf(line);
    let body = line.slice(indent);

    if (list && indent > keyIndent && body.startsWith('-')) {
      if (list.indent < 0) list.indent = indent;
      if (indent !== list.indent) throw new YamlError(n, 'list items must be indented alike');
      if (!/^-(\s|$)/.test(body)) throw new YamlError(n, `expected "- item": ${body}`);
      const value = body.slice(1).trim();
      if (/^[|>]/.test(value)) {
        const block = blockScalar(lines, i, indent, value);
        list.values.push(block.text);
        i = block.next - 1;
      } else if (value.startsWith('[') || /^[^"'\s][^:]*:\s/.test(value)) throw new YamlError(n, `a ${list.key} item must be a plain string`);
      else list.values.push(scalar(value, n));
      continue;
    }
    list = null;

    if (/^-( |$)/.test(body)) {
      if (items.length && indent !== itemIndent) throw new YamlError(n, 'contracts must be one list, items indented alike');
      items.push({ line: n, values: new Map() });
      itemIndent = indent;
      body = body.slice(1).trimStart();
      keyIndent = line.length - body.length;
      if (body === '') continue;
    } else if (!items.length) throw new YamlError(n, 'expected a list of contracts ("- id: ...")');
    else if (indent !== keyIndent) throw new YamlError(n, 'unexpected indentation (keys of a contract line up under its first key)');

    const pair = /^([A-Za-z_][A-Za-z0-9_]*)\s*:(?:\s+(.*))?$/.exec(body);
    if (!pair) throw new YamlError(n, `expected "key: value": ${body}`);
    const key = pair[1]!;
    const value = (pair[2] ?? '').trim();
    const { values } = items.at(-1)!;
    if (values.has(key)) throw new YamlError(n, `${key} given twice`);
    if (value === '') {
      list = { key, values: [], indent: -1 };
      values.set(key, list.values);
    } else if (/^[|>]/.test(value)) {
      const block = blockScalar(lines, i, keyIndent, value);
      values.set(key, block.text);
      i = block.next - 1;
    } else values.set(key, value.startsWith('[') ? flowList(value, n) : scalar(value, n));
  }
  return items;
}

/** The fenced yaml blocks whose first entry starts with "- id:": those are contract lists. */
function contractBlocks(document: string): { text: string; line: number }[] {
  const found: { text: string; line: number }[] = [];
  const lines = document.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!/^```ya?ml\s*$/.test(lines[i]!)) continue;
    const end = lines.findIndex((l, at) => at > i && /^```\s*$/.test(l));
    const body = lines.slice(i + 1, end < 0 ? undefined : end);
    const first = body.find((l) => l.trim() !== '' && !l.trim().startsWith('#'));
    if (first && /^\s*-\s+id\s*:/.test(first)) found.push({ text: body.join('\n'), line: i + 2 });
    i += body.length + 1;
  }
  return found;
}

// ---- checking ----------------------------------------------------------------------
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const isList = (v: Value | undefined): v is string[] => Array.isArray(v);
const listOf = (v: Value | undefined): string[] => (isList(v) ? v : []);

/** What is wrong with one contract; WHERE is "file:line". */
function checkItem({ values }: Item, where: string): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const written = values.get('id');
  const id = typeof written === 'string' ? written : '?';
  const wrong = (what: string): void => { errors.push(`${where}: ${id}: ${what}`); };

  const missing = REQUIRED.filter((k) => !values.has(k));
  if (missing.length) wrong(`missing ${missing.join(', ')}`);
  for (const k of TEXTS) {
    const v = values.get(k);
    if (v !== undefined && (isList(v) || !v.trim())) wrong(`${k} must be a non-empty string`);
  }
  for (const k of LISTS) {
    const v = values.get(k);
    if (v !== undefined && !(isList(v) && v.every((x) => x.trim()))) wrong(`${k} must be a list of non-empty strings`);
  }
  if (typeof written === 'string' && !ID.test(id)) errors.push(`${where}: task id ${JSON.stringify(id)} must be workstream-prefixed like "name-t01"`);
  const risk = values.get('risk');
  if (typeof risk === 'string' && risk && !RISKS.includes(risk)) wrong(`risk must be one of ${RISKS.join(', ')}`);
  const acceptance = values.get('acceptance');
  if (isList(acceptance) && !acceptance.length) wrong('acceptance is empty');
  for (const [k, v] of values) {
    for (const text of [v].flat()) if (PLACEHOLDER.test(text)) wrong(`${k} has a placeholder: ${text}`);
  }
  for (const c of listOf(values.get('verification'))) {
    if (reachesOutside(c)) wrong(`verification runs unattended in the worktree; this command reaches outside it, do it by hand: ${c}`);
  }
  const known = (k: string): boolean => k.startsWith('_') || KEYS.some((x) => x === k);
  return { errors, warnings: [...values.keys()].filter((k) => !known(k)).map((k) => `${where}: ${id}: unknown key ${k} (ignored)`) };
}

/** The keys that the factory knows, in their order. */
const fieldsOf = ({ values }: Item): Fields =>
  Object.fromEntries(KEYS.flatMap((k) => { const v = values.get(k); return v === undefined ? [] : [[k, v]]; }));
const isContract = (f: Fields): f is Contract =>
  REQUIRED.every((k) => f[k] !== undefined) && TEXTS.every((k) => !isList(f[k])) && LISTS.every((k) => f[k] === undefined || isList(f[k]));

export interface Checked { contract: Contract | null; errors: string[]; warnings: string[] }
function checked(item: Item, where: string): Checked {
  const { errors, warnings } = checkItem(item, where);
  const fields = fieldsOf(item);
  return { contract: !errors.length && isContract(fields) ? fields : null, errors, warnings };
}
const failed = (error: string): Checked => ({ contract: null, errors: [error], warnings: [] });

interface Read { items: Item[]; errors: string[] }
function readPlan(file: string): Read {
  if (!existsSync(file)) return { items: [], errors: [`${file}: no such file`] };
  try { return readItems(readFileSync(file, 'utf8'), file); } catch (e) { return { items: [], errors: [`${file}: ${message(e)}`] }; }
}
function readItems(document: string, name: string): Read {
  const items: Item[] = [];
  const errors: string[] = [];
  for (const b of contractBlocks(document)) {
    try { items.push(...parseItems(b.text, b.line)); } catch (e) { errors.push(`${name}: ${message(e)}`); }
  }
  return { items, errors };
}
/** The valid contracts in the text of a document, in their order. */
export const contractsIn = (document: string): Contract[] => readItems(document, '').items.flatMap((i) => checked(i, '').contract ?? []);

/** One contract of a plan, whose other contracts are not checked. */
export function readContract(file: string, id: string): Checked {
  const { items, errors } = readPlan(file);
  if (errors.length) return { contract: null, errors, warnings: [] };
  const item = items.find((i) => i.values.get('id') === id);
  if (item) return checked(item, `${file}:${item.line}`);
  return failed(`${file}: no contract with id ${id} (has: ${items.map((i) => i.values.get('id')).join(', ') || 'none'})`);
}

/** The one contract in canonical YAML (contractYaml), as an issue carries it. NAME is for the errors. */
export function parseContract(yaml: string, name: string): Checked {
  let items: Item[];
  try { items = parseItems(yaml); } catch (e) { return failed(message(e)); }
  const [item] = items;
  if (!item || items.length > 1) return failed(`expected exactly one contract, found ${items.length}`);
  return checked(item, `${name}:${item.line}`);
}

/** What is wrong, a line each, as the commands print it. */
export const problemLines = ({ errors, warnings }: { errors: readonly string[]; warnings: readonly string[] }): string =>
  [...warnings.map((w) => `warning: ${w}\n`), ...errors.map((e) => `error: ${e}\n`)].join('');

export interface Plans { contracts: { fields: Fields; plan: string }[]; errors: string[]; warnings: string[] }
/** Every contract in these plans, each by itself and with those it depends on. */
export const checkPlans = (files: readonly string[]): Plans => checkAll([...new Set(files)].map((plan) => ({ plan, read: readPlan(plan) })));
/** The same for the text of one document. */
export const checkPlanText = (document: string, name: string): Plans => checkAll([{ plan: name, read: readItems(document, name) }]);
function checkAll(plans: readonly { plan: string; read: Read }[]): Plans {
  const errors: string[] = [];
  const warnings: string[] = [];
  const all: { item: Item; plan: string }[] = [];
  const byId = new Map<string, { item: Item; plan: string }>();
  for (const { plan, read } of plans) {
    errors.push(...read.errors);
    if (!read.items.length && !read.errors.length) warnings.push(`${plan}: no task contracts (a fenced yaml list starting with "- id:")`);
    for (const item of read.items) {
      const own = checkItem(item, `${plan}:${item.line}`);
      errors.push(...own.errors);
      warnings.push(...own.warnings);
      const id = item.values.get('id');
      const same = typeof id === 'string' ? byId.get(id) : undefined;
      if (same) errors.push(`${plan}:${item.line}: duplicate task id ${id} (also in ${same.plan})`);
      else if (typeof id === 'string') byId.set(id, { item, plan });
      all.push({ item, plan });
    }
  }
  for (const { item, plan } of all) {
    const [id, where] = [item.values.get('id'), `${plan}:${item.line}`];
    for (const d of listOf(item.values.get('depends_on'))) {
      if (!byId.has(d)) errors.push(`${where}: ${id}: unknown dependency ${d}`);
      if (d === id) errors.push(`${where}: ${id} depends on itself`);
    }
  }
  errors.push(...cycles(new Map([...byId].map(([id, { item }]) => [id, listOf(item.values.get('depends_on'))]))));
  return { contracts: all.map(({ item, plan }) => ({ fields: fieldsOf(item), plan })), errors: [...new Set(errors)], warnings };
}

function cycles(dependencies: ReadonlyMap<string, string[]>): string[] {
  const found: string[] = [];
  const done = new Set<string>();
  const visit = (id: string, path: string[]): void => {
    for (const d of dependencies.get(id) ?? []) {
      if (path.includes(d)) found.push(`dependency cycle: ${[...path.slice(path.indexOf(d)), d].join(' -> ')}`);
      else if (dependencies.has(d) && !done.has(d)) visit(d, [...path, d]);
    }
    done.add(id);
  };
  for (const id of dependencies.keys()) if (!done.has(id)) visit(id, [id]);
  return found;
}

/** The canonical YAML of a contract. */
export function contractYaml(contract: Contract): string {
  const lines = KEYS.flatMap((k): string[] => {
    const v = contract[k];
    if (v === undefined) return [];
    if (!isList(v)) return [`${k}: ${k === 'id' || k === 'risk' ? v : JSON.stringify(v)}`];
    return v.length ? [`${k}:`, ...v.map((x) => `  - ${JSON.stringify(x)}`)] : [`${k}: []`];
  });
  return lines.map((l, i) => `${i ? '  ' : '- '}${l}\n`).join('');
}
