// factory-tools - grant read-only MCP tools and CLI commands to every factory
// session in this repository. Done once, usually through `/factory:init`.
//
//   factory-tools show
//   factory-tools add-mcp mcp__sentry__get_issue_details mcp__sentry__search_events
//   factory-tools add-cli "aws logs filter-log-events" "aws logs tail"
//   factory-tools set-env AWS_PROFILE=factory-readonly
//   factory-tools add-preflight "aws sts get-caller-identity"
//   factory-tools remove mcp|cli|env|preflight VALUE
//   factory-tools check          # run the preflight commands now
//   factory-tools clear
//
// Stored in tools.json in the repository's data folder (~/.factory-hub/repos/<owner__repo>/):
// local to this machine, never committed.
// Every session (feature implementer, bug investigator, bug fixer, verifier)
// gets exactly these, on top of its normal permissions:
//   - MCP tools by full name. No server-wide wildcards: list each read tool.
//   - CLI commands as prefixes ("aws logs tail" allows "aws logs tail ...").
//   - Environment variables (e.g. a read-only AWS profile) for the session.
//   - Preflight commands the runner must see succeed before it claims an issue
//     (e.g. an expired SSO login stops the run before any work starts).
//
// "Read-only" is enforced by the credentials, not by this list: give the
// factory a read-only AWS role and a Sentry token with read scopes only.
import { loadConfig } from '../lib/config.ts';
import { isFile, readJson, writeJson } from '../lib/files.ts';
import { die, log, out, say, usage } from '../lib/io.ts';
import { enterRepo } from '../lib/kit.ts';
import { oneLine } from '../lib/text.ts';
import { runPreflight, tools, toolsFile, validCliPrefix, validEnvKey, validMcpTool, type Tools } from '../lib/tools.ts';

type List = 'mcp' | 'bash' | 'preflight';
const EMPTY: Tools = { mcp: [], bash: [], env: {}, preflight: [] };
const LISTS: Record<string, List> = { mcp: 'mcp', cli: 'bash', preflight: 'preflight' };

const save = (change: (t: Tools) => void): void => {
  const t = tools();
  change(t);
  writeJson(toolsFile(), t);
};
const add = (list: List, value: string): void => save((t) => { t[list] = [...new Set([...t[list], value])].sort(); });

function show(): void {
  const t = tools();
  const env = Object.entries(t.env).map(([k, v]) => `${k}=${v}`);
  const part = (title: string, lines: string[]): string[] => [`${title} (${lines.length}):`, ...lines.map((l) => `  ${l}`)];
  say([...part('MCP tools', t.mcp), ...part('CLI command prefixes', t.bash), ...part('Environment', env), ...part('Preflight', t.preflight),
    `file: ${toolsFile()}`].join('\n'));
}

function setEnv(entry: string): void {
  const [, key = '', value = ''] = /^([^=]*)=([^]*)$/.exec(entry) ?? [];
  if (!validEnvKey(key)) die(`'${entry}' is not KEY=VALUE with an upper-case KEY`);
  if (key.startsWith('FACTORY_') || ['PATH', 'HOME', 'GH_TOKEN', 'GITHUB_TOKEN'].includes(key)) die(`${key} cannot be set here`);
  save((t) => { t.env[key] = value; });
  log(`session environment: ${key}=${value}`);
}

function removeValue(kind: string, value: string): void {
  const list = LISTS[kind];
  if (!list && kind !== 'env') die('remove what? mcp, cli, env or preflight');
  save((t) => { if (list) t[list] = t[list].filter((v) => v !== value); else delete t.env[value]; });
  log(`removed ${kind} ${value}`);
}

function check(): number {
  let code = 0;
  for (const c of tools().preflight) {
    const ok = runPreflight(c).code === 0;
    log(`${ok ? 'ok   ' : 'FAIL '} ${c}`);
    if (!ok) code = 1;
  }
  return code;
}

export default function main([command = 'show', ...values]: string[]): number {
  if (['-h', '--help', 'help'].includes(command)) { out(usage(import.meta.filename)); return 0; }
  loadConfig();
  enterRepo();
  const file = toolsFile();
  if (!isFile(file)) writeJson(file, EMPTY);
  else if (command !== 'clear' && !readJson(file)) die(`${file} is not valid JSON; correct it, or start again with: factory tools clear`);
  const some = (example: string): void => { if (!values.length) die(`usage: factory-tools ${command} ${example} ...`); };
  switch (command) {
    case 'show': show(); return 0;
    case 'add-mcp':
      some('mcp__server__tool');
      for (const t of values) {
        if (!validMcpTool(t)) die(`'${t}' is not a full MCP tool name (mcp__<server>__<tool>); wildcards are not accepted`);
        add('mcp', t);
        log(`allowed MCP tool: ${t}`);
      }
      return 0;
    case 'add-cli':
      some('"aws logs tail"');
      for (const c of values.map(oneLine)) {
        if (!validCliPrefix(c)) die(`'${c}' is not accepted: plain words only, and not gh, git push, curl, wget, rm, sudo, a shell or an interpreter`);
        add('bash', c);
        log(`allowed command prefix: ${c}`);
      }
      return 0;
    case 'set-env': some('KEY=VALUE'); values.forEach(setEnv); return 0;
    case 'add-preflight':
      some('"aws sts get-caller-identity"');
      for (const c of values.map(oneLine)) {
        if (!validCliPrefix(c)) die(`'${c}' is not accepted as a preflight command`);
        add('preflight', c);
        log(`preflight: ${c}`);
      }
      return 0;
    case 'remove': {
      const [kind, value, ...more] = values;
      if (kind === undefined || value === undefined || more.length) die('usage: factory-tools remove mcp|cli|env|preflight VALUE');
      removeValue(kind, value);
      return 0;
    }
    case 'check': return check();
    case 'clear': writeJson(file, EMPTY); log(`cleared ${file}`); return 0;
    default: return die(`unknown command: ${command} (see --help)`);
  }
}
