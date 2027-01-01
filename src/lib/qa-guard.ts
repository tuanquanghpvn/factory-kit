// What the agent of QA may do: read in its worktree, and reach the hosts of DEV and AWS only to read. Used by the guard,
// which sees each tool call before it runs. All that is not known here is refused. A page can still lead the browser
// elsewhere, and AWS is really kept by the policy of its profile.
import fs from 'node:fs';
import path from 'node:path';

export interface QaLimits {
  hosts: readonly string[];
  granted: readonly string[];    // rules for tools of MCP servers
  commands: readonly string[];   // first words of the commands that the human granted
  profile: string;
  root: string;                  // the worktree
  context: string;               // the folder in it where the agent may write
}

const NAME = '[a-z0-9](?:[a-z0-9-]*[a-z0-9])?';
/** dev.example.com, dev.example.com:8443, localhost:3000 or *.dev.example.com (not *.com). */
export const validHost = (host: string): boolean => new RegExp(`^(?:${NAME}(?:\\.${NAME})*|\\*\\.${NAME}(?:\\.${NAME})+)(?::[0-9]{1,5})?$`, 'i').test(host);

function allowedHost(authority: string, hosts: readonly string[]): boolean {
  const [name = '', port = ''] = authority.toLowerCase().split(':');
  return hosts.some((h) => {
    const [want = '', wantPort = ''] = h.toLowerCase().split(':');
    return (wantPort === '' || wantPort === port) && (want.startsWith('*.') ? name.endsWith(want.slice(1)) : name === want);
  });
}
const short = (text: string): string => JSON.stringify(text.slice(0, 80));
/** What is wrong with an address, or null. Its host must be readable as it stands: no user before an @. */
function addressProblem(url: string, hosts: readonly string[]): string | null {
  const [, scheme = '', authority = ''] = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)/i.exec(url) ?? [];
  if (!scheme) return `write the whole address, with https://, not ${short(url)}`;
  if (!/^(?:https?|wss?)$/i.test(scheme)) return `${short(url)} is no web address`;
  if (!/^[a-z0-9.-]+(?::[0-9]+)?$/i.test(authority)) return `the host of ${short(url)} cannot be read: write it out, without a user name`;
  return allowedHost(authority, hosts) ? null : `${authority} is not in QA_HOSTS`;
}
const urlsIn = (text: string): string[] => text.match(/[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`]*/gi) ?? [];
const firstProblem = <T>(items: readonly T[], of: (item: T) => string | null): string | null => {
  for (const i of items) { const problem = of(i); if (problem) return problem; }
  return null;
};

// ---- files ---------------------------------------------------------------------------------
/** Where a path leads, with its links followed as far as it exists. */
function real(file: string): string {
  try { return fs.realpathSync(file); } catch {
    const up = path.dirname(file);
    return up === file ? file : path.join(real(up), path.basename(file));
  }
}
const isInside = (file: string, root: string): boolean => `${real(path.resolve(root, file))}/`.startsWith(`${real(root)}/`);
/** A file that is there, outside the worktree. Something else, such as the pattern "/login", is no file. */
const isOutside = (text: string, root: string): boolean => text !== '/dev/null' && !text.includes('\0') && text.length < 4096
  && fs.existsSync(path.resolve(root, text)) && !isInside(text, root);
/** A plain name below its folder, and below it with links followed too. None with a dot first: .git and .claude are not
 *  for the agent. TO WRITE: only in the folder for that, so that it replaces nothing that somebody runs or reads. */
function isPlain(file: string, { root, context }: QaLimits, toWrite: boolean): boolean {
  const own = file.replace(/^\.\//, '');
  const below = own.startsWith(`${context}/`);
  return /^\w[\w.-]*(?:\/\w[\w.-]*)*$/.test(below ? own.slice(context.length + 1) : own) && (below || !toWrite) && isInside(own, root);
}

// ---- a shell command ---------------------------------------------------------------------
type Words = string[];
/** The simple commands of a line, in words without their quotes; null for all in which the shell would change a word
 *  or write a file: variables, patterns, braces, subshells, redirections but those to /dev/null. */
export function simpleCommands(line: string): Words[] | null {
  if (/[\x00-\x08\x0b-\x1f\x7f]/.test(line)) return null;
  const all: Words[] = [[]];
  let word: string | null = null;
  const end = (): void => { if (word !== null) all.at(-1)!.push(word); word = null; };
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === "'") {
      const to = line.indexOf("'", i + 1);
      if (to < 0) return null;
      word = (word ?? '') + line.slice(i + 1, to);
      i = to;
    } else if (c === '"') {
      word ??= '';
      for (i++; line[i] !== '"'; i++) {
        if (i >= line.length || line[i] === '`' || line[i] === '$') return null;
        if (line[i] === '\\') {
          if (line[i + 1] === '\n') return null;
          if (/["\\$`]/.test(line[i + 1] ?? '')) i++;
        }
        word += line[i];
      }
    } else if (c === '\\') {
      if (i + 1 >= line.length) return null;
      if (line[++i] !== '\n') word = (word ?? '') + line[i];
    } else if (c === '>' || c === '<' || (c === '&' && line[i + 1] === '>')) {
      const to = /^(?:>&[12]|&?>{1,2} ?\/dev\/null)(?=[\s;|&]|$)/.exec(line.slice(i))?.[0];
      if (!to || (word !== null && !/^[12]$/.test(word))) return null;
      word = null;
      i += to.length - 1;
    } else if (/[;|&\n]/.test(c)) {
      end();
      if (all.at(-1)!.length) all.push([]);
    } else if (c === ' ' || c === '\t') end();
    else if (/[$`{}()*?[\]~!]/.test(c)) return null;
    else if (c === '#' && word === null) { while (i + 1 < line.length && line[i + 1] !== '\n') i++; }
    else word = (word ?? '') + c;
  }
  end();
  return all.filter((w) => w.length);
}

/** The values that an argument can hold: itself, what follows a =, what follows one or several short options. */
const valuesOf = (arg: string): string[] => [arg, ...(arg.includes('=') ? [arg.slice(arg.indexOf('=') + 1)] : []), ...(/^-[^-]./.test(arg) ? [...arg.slice(2)].map((_, i) => arg.slice(2 + i)) : [])];
const readsOutside = (args: Words, root: string): string | null =>
  firstProblem(args.flatMap(valuesOf), (v) => (isOutside(v, root) ? `${short(v)} is outside your folder` : null));

// The options of curl that are allowed: without a value, and with one.
const FLAGS = new Set(['silent', 'show-error', 'fail', 'fail-with-body', 'include', 'head', 'get', 'verbose', 'compressed', 'no-progress-meter', 'no-buffer', 'globoff', 'insecure', 'http1.1', 'http2', 'retry-all-errors']);
const LETTERS = 'sSfiIGvkNg';
const VALUES: Readonly<Record<string, string>> = {
  A: 'user-agent', b: 'cookie', c: 'cookie-jar', d: 'data', D: 'dump-header', F: 'form', H: 'header', m: 'max-time', o: 'output', T: 'upload-file', u: 'user', w: 'write-out', X: 'request',
};
const LONG = new Set([...Object.values(VALUES), 'data-raw', 'data-ascii', 'data-binary', 'data-urlencode', 'json', 'url-query', 'form-string', 'referer', 'connect-timeout', 'retry', 'retry-delay', 'retry-max-time', 'oauth2-bearer']);

/** What a value of an option does beside being a value: it can name a file to read or to write. */
function curlValueProblem(option: string, value: string, limits: QaLimits): string | null {
  const read = (file: string): string | null => (file === '-' || isPlain(file, limits, false) ? null : `curl sends only files below your folder, by their plain name, not ${short(file)}`);
  switch (option) {
    case 'output': case 'dump-header': case 'cookie-jar':
      return value === '/dev/null' || value === '-' || isPlain(value, limits, true) ? null : `curl writes only to a plain name below ${limits.context}/, not to ${short(value)}`;
    case 'write-out': return value.startsWith('@') || value.includes('%output') ? 'curl -w only with a text, without a file' : null;
    case 'upload-file': return read(value);
    case 'cookie': return value.includes('=') ? null : read(value);
    case 'data': case 'data-ascii': case 'data-binary': case 'json': case 'header': return value.startsWith('@') ? read(value.slice(1)) : null;
    case 'data-urlencode': case 'url-query': { const at = /^[^=@]*@([^]*)$/.exec(value)?.[1]; return at === undefined ? null : read(at); }
    case 'form': {
      const [, mark = '', rest = ''] = /^[^=]*=([@<]?)([^]*)$/.exec(value) ?? [];
      if (/;\s*(?:headers|encoder)/i.test(rest)) return 'curl -F without headers';
      return mark ? /^[^;]*(?:;(?:type|filename)=[\w./+-]+)*$/.test(rest) ? read(rest.split(';')[0]!) : 'curl -F: only the plain name of a file, with ;type= or ;filename=' : null;
    }
    default: return null;
  }
}
function curlProblem(args: Words, limits: QaLimits): string | null {
  const addresses: string[] = [];
  const value = (option: string, given: string | undefined): string | null => (given === undefined ? `curl: ${option} has no value` : curlValueProblem(option, given, limits));
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    let problem: string | null = null;
    if (a.startsWith('--')) {
      const name = a.slice(2);
      if (name === 'url') addresses.push(args[++i] ?? '');
      else if (LONG.has(name)) problem = value(name, args[++i]);
      else if (!FLAGS.has(name)) problem = name.startsWith('location') ? FOLLOWS : `curl ${short(a)} is not allowed here${a.includes('=') ? ': write a value as the next word' : ''}`;
    } else if (/^-./.test(a)) {
      for (let k = 1; k < a.length && !problem; k++) {
        const letter = a[k]!;
        const name = VALUES[letter];
        if (name) { problem = value(name, a.slice(k + 1) || args[++i]); break; }
        if (!LETTERS.includes(letter)) problem = letter === 'L' ? FOLLOWS : `curl -${letter} is not allowed here`;
      }
    } else addresses.push(a);
    if (problem) return problem;
  }
  return addresses.length ? firstProblem(addresses, (url) => (/^(?![a-z][a-z0-9+.-]*:\/\/)|^https?:/i.test(url) ? addressProblem(url, limits.hosts) : `${short(url)} is no web address`)) : 'curl without an address';
}
const FOLLOWS = 'curl -L follows a redirect to any host: read its Location and ask for that address';

/** What only reads, and hands out no secrets, rights or settings of a function. */
const AWS: Readonly<Record<string, RegExp>> = {
  sts: /^get-caller-identity$/,
  logs: /^(?:tail|filter-log-events|get-log-events|get-query-results|start-query|describe-log-groups|describe-log-streams)$/,
  dynamodb: /^(?:get-item|batch-get-item|query|scan|describe-table|list-tables)$/,
  s3: /^ls$/,
  s3api: /^(?:head-object|list-objects|list-objects-v2)$/,
  sqs: /^(?:get-queue-attributes|get-queue-url|list-queues)$/,
  stepfunctions: /^(?:list-state-machines|list-executions|describe-execution|get-execution-history)$/,
  cloudwatch: /^(?:get-metric-data|get-metric-statistics|list-metrics|describe-alarms)$/,
  cloudformation: /^(?:describe-stack-events|describe-stack-resources|list-stacks)$/,
  events: /^(?:list-rules|describe-rule)$/,
};
const AWS_GLOBAL = ['--profile', '--region', '--output', '--endpoint-url', '--ca-bundle', '--no-verify-ssl', '--no-sign-request', '--debug', '--color', '--cli-input-json', '--cli-input-yaml'];
function awsProblem(args: Words, profile: string): string | null {
  if (!profile) return 'aws needs QA_AWS_PROFILE, a profile that can only read';
  const profiles: string[] = [];
  const words: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const [name = '', given] = args[i]!.startsWith('--') ? [args[i]!.split('=')[0]!, args[i]!.includes('=') ? args[i]!.slice(args[i]!.indexOf('=') + 1) : undefined] : [];
    if (['--profile', '--region', '--output'].includes(name)) { const v = given ?? args[++i] ?? ''; if (name === '--profile') profiles.push(v); }
    // aws takes an option that is cut short as the whole one.
    else if (name && AWS_GLOBAL.some((g) => g.startsWith(name))) return `aws ${name} is not allowed here`;
    else if (name && words.length < 2) return 'aws: the service and the operation come first, then their options';
    else words.push(args[i]!);
  }
  const [service = '', operation = ''] = words;
  if (!Object.hasOwn(AWS, service) || !AWS[service]!.test(operation)) return `aws ${service} ${operation} is not one of the calls that only read: ${Object.keys(AWS).join(', ')}`;
  if (!profiles.length || profiles.some((p) => p !== profile)) return `aws needs --profile ${profile}`;
  // Older versions of aws also load a value that is an address. One inside a filter is a text.
  return firstProblem(words, (w) => (/fileb?:\/\//i.test(w) || (/(?:^|=)https?:\/\//i.test(w) && !/^(?:--queue-url=)?https:\/\/sqs\.[a-z0-9-]+\.amazonaws\.com\//.test(w)) ? `aws does not get ${short(w)}` : null));
}
function gitProblem([sub = '', ...args]: Words): string | null {
  if (!['show', 'log', 'ls-files'].includes(sub)) return 'git only for show, log and ls-files';
  return firstProblem(args, (a) => (/^--(?:ou|ext|textc)/.test(a) || /^-O/.test(a) ? `git ${sub} ${short(a)} is not allowed here` : null));
}

/** Without the pattern, where it surely is one: "/login" can be a folder too. An option that gives the pattern, such as -e,
 *  makes a file of the first word, also when it comes later. */
function grepFiles(args: Words): Words {
  const first = args.findIndex((a) => !a.startsWith('-'));
  return args.every((a) => !a.startsWith('-') || /^-[rnRilohHcvwEFPqsx]+$/.test(a)) ? args.filter((_, i) => i !== first) : args;
}
const READERS = ['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'jq', 'sort', 'cut'];
const HARMLESS = ['date', 'sleep', 'pwd', 'echo', 'true'];
function commandProblem(line: string, limits: QaLimits): string | null {
  const commands = simpleCommands(line);
  if (!commands) return 'write plain commands, each text with special signs in single quotes: no variables, $(...), patterns, braces, subshells or files to write to';
  return firstProblem(commands, ([name = '', ...args]) => {
    if (name === 'curl') return curlProblem(args, limits);
    if (name === 'aws') return awsProblem(args, limits.profile);
    if (name === 'git') return gitProblem(args) ?? readsOutside(args, limits.root);
    if (name === 'printenv') return args.length && args.every((a) => /^QA_[A-Z0-9_]+$/.test(a)) ? null : 'printenv only for the test accounts: printenv QA_NAME';
    if (name === 'jq' && args.some((a) => /\$ENV\b|(?:^|[^.\w"$])(?:env\b(?!\s*:)|import\b|include\b)/.test(a) || /^-[a-zA-Z]*[fL]|^--(?:fr|li)/.test(a))) return 'jq only with a filter in the command, and without env, import and include';
    if (name === 'sort' && args.some((a) => /^-[a-zA-Z]*[oT]|^--[octf]/.test(a))) return 'sort only reads';
    if (name === 'uniq') return args.every((a) => /^-[cdiu]+$/.test(a)) ? null : 'uniq only after a |, with -c, -d, -i or -u';
    if (name === 'grep') return readsOutside(grepFiles(args), limits.root);
    if (READERS.includes(name)) return readsOutside(args, limits.root);
    if (HARMLESS.includes(name)) return readsOutside(args, limits.root);
    // Of what else the human granted only the addresses that stand there can be seen.
    if (limits.commands.includes(name)) return readsOutside(args, limits.root) ?? firstProblem(args.flatMap(urlsIn), (u) => addressProblem(u, limits.hosts));
    return `${short(name)} is not a command for QA`;
  });
}

// ---- other tools ---------------------------------------------------------------------------
/** mcp__NAME and mcp__NAME__* stand for all tools of that server. */
export const isGranted = (tool: string, granted: readonly string[]): boolean => granted.some((g) => {
  const all = /^mcp__.+__\*$/.test(g) ? g.slice(0, -1) : /^mcp__.+__/.test(g) ? '' : `${g}__`;
  return tool === g || (all !== '' && tool.startsWith(all));
});

/** UPLOADS: the files that it names are read, and not written. */
function inputProblem(value: unknown, limits: QaLimits, uploads: boolean, key = ''): string | null {
  if (typeof value === 'string') {
    if (/^(?:url|uri|href)$/i.test(key)) return value === 'about:blank' ? null : addressProblem(value, limits.hosts);
    if (/script|function|code|expression/i.test(key) && value) return 'no scripts in the page: use it as a person does';
    if (/file|path|dir/i.test(key) && value !== '/') {
      const own = path.relative(real(limits.root), real(path.resolve(limits.root, value)));
      if (!isInside(value, limits.root)) return `${short(value)} is outside your folder`;
      if (own && !isPlain(own, limits, !uploads && own.includes('/'))) return `${short(value)} is not for you: save below ${limits.context}/`;
    }
    return firstProblem(urlsIn(value), (u) => addressProblem(u, limits.hosts));
  }
  if (typeof value !== 'object' || value === null) return null;
  return firstProblem(Object.entries(value), ([k, v]) => inputProblem(v, limits, uploads, Array.isArray(value) ? key : k));
}

/** Why this tool call is not for QA; null when it is. */
export function qaProblem(tool: string, input: unknown, limits: QaLimits): string | null {
  const given = (input ?? {}) as Record<string, unknown>;
  if (tool === 'Bash') return typeof given['command'] === 'string' ? commandProblem(given['command'], limits) : 'a command that cannot be read';
  if (['Read', 'Grep', 'Glob', 'LS'].includes(tool)) {
    const where = [given['file_path'], given['path'], ...(tool === 'Glob' && typeof given['pattern'] === 'string' ? given['pattern'].split(/[{},]/) : [])].filter((p) => typeof p === 'string');
    return firstProblem(where, (p) => (p.startsWith('~') || p.split('/').includes('..') || !isInside(p.split('*')[0]!, limits.root) ? `${short(p)} is outside your folder` : null));
  }
  if (!tool.startsWith('mcp__')) return null;
  if (!isGranted(tool, limits.granted)) return `${tool} was not granted (QA_TOOLS)`;
  if (/evaluate|run_code|javascript|script|execute/i.test(tool.split('__').slice(2).join('__'))) return 'no scripts in the page: use it as a person does';
  return inputProblem(input, limits, /upload/i.test(tool));
}
