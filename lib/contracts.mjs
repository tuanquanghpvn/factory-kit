// Task contracts: parse, validate and print the fenced ```yaml task lists in plan documents.
//
// The format is software-factory's (github.com/PaddyMc/software-factory): a plan document
// holds a fenced `yaml` list of mappings with eight required keys, so a plan written for
// one factory works in the other. factory-kit also understands three optional keys
// (scope, invariants, edge_cases); any other key is a warning, not an error.
//
//   node contracts.mjs validate [--json] FILE...   every contract in these plans; exit 1 on errors
//   node contracts.mjs get FILE ID                  one contract as JSON (its file checked alone)
//   node contracts.mjs yaml FILE ID                 one contract as canonical YAML (for an issue)
//   node contracts.mjs parse-block FILE             the contract in a canonical YAML file, as JSON
//
// The YAML read here is a small, safe subset, enough for contracts: a list of mappings
// whose values are plain, 'single' or "double" quoted scalars, [flow, lists] on one line,
// or block lists of scalars. Anything else is reported with its line, never guessed.

import { readFileSync } from "node:fs";

export const REQUIRED = ["id", "goal", "spec_refs", "depends_on", "non_goals", "acceptance", "verification", "risk"];
export const OPTIONAL = ["scope", "invariants", "edge_cases"];
const LISTS = new Set(["spec_refs", "depends_on", "non_goals", "acceptance", "verification", ...OPTIONAL]);
const RISKS = ["low", "medium", "high"];
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*-t\d{2}[a-z]?$/;
const PLACEHOLDER_RE = /\b(TODO|TBD|FIXME|XXX)\b|<[A-Z_ ]+>/;
// Verification commands run unattended in the worktree: nothing that reaches outside it.
const REFUSED = [/\bsudo\b/, /(^|[\s;&|(])gh(\s|$)/, /\bgit\s+push\b/, /\bcurl\b/, /\bwget\b/,
  /\bterraform\s+(apply|destroy)\b/, /\bkubectl\b/, /\bdocker\s+push\b/, /\bssh\b/, /\bscp\b/];

class YamlError extends Error {
  constructor(line, msg) { super(`line ${line}: ${msg}`); this.line = line; }
}

function stripComment(s) {
  // A # starts a comment only outside quotes and after whitespace (or at the start).
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q) { if (q === "'" && s[i + 1] === "'") { i++; continue; } q = null; } else if (c === "\\" && q === '"') i++; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === "#" && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i).trimEnd();
  }
  return s.trimEnd();
}

function scalar(raw, line) {
  const s = raw.trim();
  if (s === "") return "";
  if (s[0] === '"') {
    let j = 1, out = "";
    for (; j < s.length; j++) {
      const c = s[j];
      if (c === "\\") { j++; const e = s[j]; out += ({ n: "\n", t: "\t", '"': '"', "\\": "\\", "/": "/" })[e] ?? (e === undefined ? "" : "\\" + e); continue; }
      if (c === '"') break;
      out += c;
    }
    if (j >= s.length) throw new YamlError(line, "unterminated double-quoted string");
    if (s.slice(j + 1).trim() !== "") throw new YamlError(line, `text after a quoted string: ${s.slice(j + 1).trim()}`);
    return out;
  }
  if (s[0] === "'") {
    let j = 1, out = "";
    for (; j < s.length; j++) {
      if (s[j] === "'") { if (s[j + 1] === "'") { out += "'"; j++; continue; } break; }
      out += s[j];
    }
    if (j >= s.length) throw new YamlError(line, "unterminated single-quoted string");
    if (s.slice(j + 1).trim() !== "") throw new YamlError(line, `text after a quoted string: ${s.slice(j + 1).trim()}`);
    return out;
  }
  if (s[0] === "{" || s[0] === "&" || s[0] === "*" || s[0] === "!") throw new YamlError(line, `unsupported YAML: ${s}`);
  return s;
}

function flowList(raw, line) {
  const s = raw.trim();
  if (!s.endsWith("]")) throw new YamlError(line, "a [flow, list] must end on the same line");
  const body = s.slice(1, -1);
  const items = []; let cur = "", q = null;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (q) { cur += c; if (c === "\\" && q === '"') { cur += body[++i] ?? ""; continue; } if (c === q) { if (q === "'" && body[i + 1] === "'") { cur += body[++i]; continue; } q = null; } continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === "[" || c === "{") throw new YamlError(line, "nested lists or mappings are not supported in a contract");
    if (c === ",") { items.push(cur); cur = ""; continue; }
    cur += c;
  }
  if (q) throw new YamlError(line, "unterminated string in a [flow, list]");
  if (cur.trim() !== "" || items.length) items.push(cur);
  return items.map((x) => {
    if (x.trim() === "") throw new YamlError(line, "empty item in a [flow, list]");
    return scalar(x, line);
  });
}

// blockScalar(lines, i, parentIndent, header) -> [value, nextIndex]: a | or > block scalar
// (with optional - or + chomping) made of the lines indented deeper than its parent.
function blockScalar(lines, i, parentIndent, header, n) {
  const m = header.match(/^([|>])([-+]?)\s*$/);
  if (!m) throw new YamlError(n, `unsupported block scalar header: ${header}`);
  const body = []; let j = i + 1, ind = -1;
  for (; j < lines.length; j++) {
    const raw = lines[j].raw;
    if (raw.trim() === "") { body.push(""); continue; }
    const k = raw.match(/^ */)[0].length;
    if (k <= parentIndent) break;
    if (ind < 0) ind = k;
    if (k < ind) throw new YamlError(lines[j].n, "a block scalar's lines must be indented alike");
    body.push(raw.slice(ind));
  }
  while (body.length && body[body.length - 1] === "") { body.pop(); j--; }
  let v;
  if (m[1] === "|") v = body.join("\n");
  else v = body.join("\n").split(/\n{2,}/).map((p) => p.split("\n").join(" ")).join("\n");
  if (m[2] !== "-") v += "\n";
  return [m[2] === "-" ? v : v.replace(/\n+$/, "\n"), j];
}

// parseContracts(text, firstLine) -> [{...mapping, _line}]
export function parseContracts(text, firstLine = 1) {
  const lines = text.split("\n").map((l, i) => ({ n: firstLine + i, raw: l.replace(/\r$/, "") }));
  const items = [];
  let item = null, itemIndent = -1, keyIndent = -1, listKey = null, listIndent = -1;
  for (let i = 0; i < lines.length; i++) {
    const { n, raw } = lines[i];
    if (/\t/.test(raw.match(/^\s*/)[0])) throw new YamlError(n, "indent with spaces, not tabs");
    const text = stripComment(raw);
    if (text.trim() === "" || text.trim() === "---") continue;
    const indent = text.match(/^ */)[0].length;
    let body = text.slice(indent);
    if (listKey && indent > keyIndent && body.startsWith("-")) {
      if (listIndent < 0) listIndent = indent;
      if (indent !== listIndent) throw new YamlError(n, "list items must be indented alike");
      if (!/^-(\s|$)/.test(body)) throw new YamlError(n, `expected "- item": ${body}`);
      const v = body.slice(1).trim();
      if (/^[|>]/.test(v)) { const [val, j] = blockScalar(lines, i, indent, v, n); item[listKey].push(val.replace(/\n$/, "")); i = j - 1; continue; }
      if (v.startsWith("[") || /^[^"'\s][^:]*:\s/.test(v)) throw new YamlError(n, `a ${listKey} item must be a plain string`);
      item[listKey].push(scalar(v, n));
      continue;
    }
    listKey = null; listIndent = -1;
    if (body.startsWith("- ") || body === "-") {
      if (item && indent !== itemIndent) throw new YamlError(n, "contracts must be one list, items indented alike");
      item = { _line: n }; items.push(item); itemIndent = indent;
      body = body.slice(1).trimStart(); keyIndent = indent + (text.slice(indent).length - body.length);
      if (body === "") continue;
    } else if (!item) {
      throw new YamlError(n, "expected a list of contracts (\"- id: ...\")");
    } else if (indent !== keyIndent) {
      throw new YamlError(n, `unexpected indentation (keys of a contract line up under its first key)`);
    }
    const m = body.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:(\s+(.*))?$/);
    if (!m) throw new YamlError(n, `expected "key: value": ${body}`);
    const key = m[1], val = (m[3] ?? "").trim();
    if (Object.hasOwn(item, key)) throw new YamlError(n, `${key} given twice`);
    if (val === "") { item[key] = []; listKey = key; continue; }
    if (/^[|>]/.test(val)) { const [v, j] = blockScalar(lines, i, keyIndent, val, n); item[key] = v.replace(/\n$/, ""); i = j - 1; continue; }
    item[key] = val.startsWith("[") ? flowList(val, n) : scalar(val, n);
  }
  return items;
}

// Fenced ```yaml blocks whose first entry starts with "- id:" are contract lists.
export function contractBlocks(doc) {
  const out = []; const lines = doc.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!/^```ya?ml\s*$/.test(lines[i])) continue;
    let j = i + 1; const body = [];
    while (j < lines.length && !/^```\s*$/.test(lines[j])) body.push(lines[j++]);
    const first = body.find((l) => l.trim() !== "" && !l.trim().startsWith("#"));
    if (first && /^\s*-\s+id\s*:/.test(first)) out.push({ text: body.join("\n"), line: i + 2 });
    i = j;
  }
  return out;
}

// checkTask(t, plan) -> {errors, warnings}
export function checkTask(t, plan) {
  const errors = [], warnings = [], where = `${plan}:${t._line ?? "?"}`;
  const id = typeof t.id === "string" ? t.id : "?";
  const missing = REQUIRED.filter((k) => !Object.hasOwn(t, k));
  if (missing.length) errors.push(`${where}: ${id}: missing ${missing.join(", ")}`);
  for (const k of Object.keys(t)) {
    if (k.startsWith("_")) continue;
    if (!REQUIRED.includes(k) && !OPTIONAL.includes(k)) warnings.push(`${where}: ${id}: unknown key ${k} (ignored)`);
  }
  for (const k of ["id", "goal", "risk"]) {
    if (Object.hasOwn(t, k) && (typeof t[k] !== "string" || t[k].trim() === "")) errors.push(`${where}: ${id}: ${k} must be a non-empty string`);
  }
  for (const k of LISTS) {
    if (!Object.hasOwn(t, k)) continue;
    if (!Array.isArray(t[k]) || !t[k].every((x) => typeof x === "string" && x.trim() !== "")) errors.push(`${where}: ${id}: ${k} must be a list of non-empty strings`);
  }
  if (typeof t.id === "string" && !ID_RE.test(t.id)) errors.push(`${where}: task id ${JSON.stringify(t.id)} must be workstream-prefixed like "name-t01"`);
  if (typeof t.risk === "string" && t.risk && !RISKS.includes(t.risk)) errors.push(`${where}: ${id}: risk must be one of ${RISKS.join(", ")}`);
  if (Array.isArray(t.acceptance) && t.acceptance.length === 0) errors.push(`${where}: ${id}: acceptance is empty`);
  for (const k of Object.keys(t)) {
    const vals = Array.isArray(t[k]) ? t[k] : [t[k]];
    for (const v of vals) if (typeof v === "string" && PLACEHOLDER_RE.test(v)) errors.push(`${where}: ${id}: ${k} has a placeholder: ${v}`);
  }
  for (const c of Array.isArray(t.verification) ? t.verification : []) {
    if (REFUSED.some((re) => re.test(c))) errors.push(`${where}: ${id}: verification runs unattended in the worktree; this command reaches outside it, do it by hand: ${c}`);
  }
  return { errors, warnings };
}

export function loadPlan(file) {
  const doc = readFileSync(file, "utf8");
  const tasks = [], errors = [];
  for (const b of contractBlocks(doc)) {
    try { for (const t of parseContracts(b.text, b.line)) tasks.push({ ...t, _plan: file }); }
    catch (e) { errors.push(`${file}: ${e.message}`); }
  }
  return { tasks, errors };
}

export function validate(files) {
  const tasks = [], errors = [], warnings = [], byId = new Map();
  for (const f of [...new Set(files)]) {
    let r;
    try { r = loadPlan(f); } catch (e) { errors.push(`${f}: ${e.code === "ENOENT" ? "no such file" : e.message}`); continue; }
    errors.push(...r.errors);
    if (!r.tasks.length && !r.errors.length) warnings.push(`${f}: no task contracts (a fenced yaml list starting with "- id:")`);
    for (const t of r.tasks) {
      const c = checkTask(t, f); errors.push(...c.errors); warnings.push(...c.warnings);
      if (typeof t.id === "string") {
        if (byId.has(t.id)) errors.push(`${f}:${t._line}: duplicate task id ${t.id} (also in ${byId.get(t.id)._plan})`);
        else byId.set(t.id, t);
      }
      tasks.push(t);
    }
  }
  for (const t of tasks) {
    for (const d of Array.isArray(t.depends_on) ? t.depends_on : []) {
      if (!byId.has(d)) errors.push(`${t._plan}:${t._line}: ${t.id}: unknown dependency ${d}`);
      if (d === t.id) errors.push(`${t._plan}:${t._line}: ${t.id} depends on itself`);
    }
  }
  // Cycles.
  const state = new Map();
  const visit = (id, path) => {
    state.set(id, 1);
    for (const d of byId.get(id)?.depends_on ?? []) {
      if (!byId.has(d)) continue;
      if (state.get(d) === 1) { errors.push(`dependency cycle: ${[...path.slice(path.indexOf(d)), d].join(" -> ")}`); continue; }
      if (!state.get(d)) visit(d, [...path, d]);
    }
    state.set(id, 2);
  };
  for (const id of byId.keys()) if (!state.get(id)) visit(id, [id]);
  return { tasks, errors: [...new Set(errors)], warnings };
}

const clean = (t) => { const o = {}; for (const k of [...REQUIRED, ...OPTIONAL]) if (Object.hasOwn(t, k)) o[k] = t[k]; return o; };

export function toYaml(t) {
  const q = (s) => JSON.stringify(s);
  const out = [];
  let first = true;
  for (const k of [...REQUIRED, ...OPTIONAL]) {
    if (!Object.hasOwn(t, k)) continue;
    const lead = first ? "- " : "  "; first = false;
    const v = t[k];
    if (Array.isArray(v)) {
      if (!v.length) out.push(`${lead}${k}: []`);
      else { out.push(`${lead}${k}:`); for (const x of v) out.push(`    - ${q(x)}`); }
    } else out.push(`${lead}${k}: ${k === "id" || k === "risk" ? v : q(v)}`);
  }
  return out.join("\n") + "\n";
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const json = rest[0] === "--json" ? (rest.shift(), true) : false;
  if (cmd === "validate") {
    const r = validate(rest);
    if (json) { process.stdout.write(JSON.stringify({ tasks: r.tasks.map((t) => ({ ...clean(t), plan: t._plan })), errors: r.errors, warnings: r.warnings }) + "\n"); }
    else {
      for (const t of r.tasks) console.log(`${t.id}\t${t.risk}\tdepends on: ${(t.depends_on ?? []).join(", ") || "-"}\t${t._plan}`);
      for (const w of r.warnings) console.error(`warning: ${w}`);
      for (const e of r.errors) console.error(`error: ${e}`);
      console.error(`${r.tasks.length} contract(s), ${r.errors.length} error(s), ${r.warnings.length} warning(s)`);
    }
    return r.errors.length ? 1 : 0;
  }
  if (cmd === "get" || cmd === "yaml") {
    const [file, id] = rest;
    if (!file || !id) { console.error(`usage: contracts.mjs ${cmd} FILE ID`); return 2; }
    let r;
    try { r = loadPlan(file); } catch (e) { console.error(`error: ${file}: ${e.code === "ENOENT" ? "no such file" : e.message}`); return 1; }
    if (r.errors.length) { r.errors.forEach((e) => console.error(`error: ${e}`)); return 1; }
    const t = r.tasks.find((x) => x.id === id);
    if (!t) { console.error(`error: ${file}: no contract with id ${id} (has: ${r.tasks.map((x) => x.id).join(", ") || "none"})`); return 1; }
    const c = checkTask(t, file);
    c.warnings.forEach((w) => console.error(`warning: ${w}`));
    if (c.errors.length) { c.errors.forEach((e) => console.error(`error: ${e}`)); return 1; }
    process.stdout.write(cmd === "get" ? JSON.stringify(clean(t)) + "\n" : toYaml(clean(t)));
    return 0;
  }
  if (cmd === "parse-block") {
    const [file] = rest;
    let items;
    try { items = parseContracts(readFileSync(file, "utf8")); } catch (e) { console.error(`error: ${e.message}`); return 1; }
    if (items.length !== 1) { console.error(`error: expected exactly one contract, found ${items.length}`); return 1; }
    const c = checkTask(items[0], file);
    if (c.errors.length) { c.errors.forEach((e) => console.error(`error: ${e}`)); return 1; }
    process.stdout.write(JSON.stringify(clean(items[0])) + "\n");
    return 0;
  }
  console.error("usage: contracts.mjs validate [--json] FILE... | get FILE ID | yaml FILE ID | parse-block FILE");
  return 2;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("/contracts.mjs")) {
  process.exitCode = main(process.argv.slice(2));
}
