// What the agent of QA may reach: the hosts of DEV, and AWS only to read. Used by the guard, which sees each tool call
// before it runs. A page can still lead the browser elsewhere, and AWS is really kept by the policy of its profile.

export interface QaLimits { hosts: readonly string[]; granted: readonly string[]; profile: string }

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
/** What is wrong with an address, or null. Its host must be readable as it stands: no variable, no user before an @. */
function addressProblem(url: string, hosts: readonly string[]): string | null {
  const [, scheme = '', authority = ''] = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)/i.exec(url) ?? [];
  if (!/^(?:https?|wss?)$/i.test(scheme)) return `${url.slice(0, 80)} is no web address`;
  if (!/^[a-z0-9.-]+(?::[0-9]+)?$/i.test(authority)) return `the host of ${url.slice(0, 80)} cannot be read: write it out, without variables or a user name`;
  return allowedHost(authority, hosts) ? null : `${authority} is not in QA_HOSTS`;
}
const urlsIn = (text: string): string[] => text.match(/[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`]*/gi) ?? [];

// ---- a shell command ---------------------------------------------------------------------
type Words = string[];
/** The simple commands of a line, in words without their quotes; null for what this cannot read with certainty. */
export function simpleCommands(line: string): Words[] | null {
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
        if (i >= line.length || line[i] === '`' || (line[i] === '$' && line[i + 1] === '(')) return null;
        if (line[i] === '\\' && /["\\$`\n]/.test(line[i + 1] ?? '')) i++;
        word += line[i];
      }
    } else if (c === '\\') {
      if (line[++i] !== '\n') word = (word ?? '') + (line[i] ?? '');
    } else if (c === '`' || (c === '$' && /['"(]/.test(line[i + 1] ?? '')) || (/[<>]/.test(c) && line[i + 1] === '(') || (c === '<' && line[i + 1] === '<')) return null;
    else if (/[;|&\n()]/.test(c)) {
      // 2>&1 and &> are no end of a command.
      if (c === '&' && (/[<>]$/.test(word ?? '') || line[i + 1] === '>')) { word = (word ?? '') + c; continue; }
      end();
      if (all.at(-1)!.length) all.push([]);
    } else if (/\s/.test(c)) end();
    else if (c === '#' && word === null) { while (i + 1 < line.length && line[i + 1] !== '\n') i++; }
    else word = (word ?? '') + c;
  }
  end();
  return all.filter((w) => w.length);
}

/** A file below the current folder, or nowhere. */
const nearby = (file: string): boolean => file === '/dev/null' || file === '-' || (!/^[/~$]/.test(file) && !/(^|\/)\.\.(\/|$)/.test(file));

// The options of curl that take a value: what follows them is no address.
const SHORT = 'AbcCdDeEFhHKmoPQrtTuUwxXyYz';
const LONG = new Set(['user-agent', 'cookie', 'cookie-jar', 'data', 'data-raw', 'data-binary', 'data-urlencode', 'data-ascii', 'json', 'dump-header', 'referer', 'form',
  'form-string', 'header', 'max-time', 'connect-timeout', 'output', 'output-dir', 'retry', 'retry-delay', 'retry-max-time', 'user', 'write-out', 'request', 'range', 'upload-file', 'url-query', 'oauth2-bearer']);
const FLAGS = new Set(['silent', 'show-error', 'fail', 'fail-with-body', 'include', 'head', 'get', 'verbose', 'compressed', 'no-progress-meter', 'no-buffer', 'globoff', 'http1.1', 'http2', 'retry-all-errors', 'create-dirs', 'remote-name']);
const WRITES = new Set(['o', 'output', 'output-dir', 'c', 'cookie-jar', 'D', 'dump-header']);
const SENDS = new Set(['d', 'data', 'data-binary', 'data-ascii', 'data-urlencode', 'json', 'F', 'form', 'T', 'upload-file', 'b', 'cookie', 'H', 'header']);

function curlProblem(args: Words, hosts: readonly string[]): string | null {
  const addresses: string[] = [];
  const check = (option: string, value: string | undefined): string | null => {
    if (value === undefined) return `curl: ${option} has no value`;
    if (WRITES.has(option) && !nearby(value)) return `curl writes only below the current folder, not to ${value}`;
    if (!SENDS.has(option)) return null;
    const file = /^(?:T|upload-file)$/.test(option) ? value : /^(?:b|cookie)$/.test(option) ? (value.includes('=') ? '' : value) : /^(?:[^=@]*=)?[@<](.*)$/s.exec(value)?.[1] ?? '';
    return file && !nearby(file) ? `curl sends only files below the current folder, not ${file}` : null;
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    let problem: string | null = null;
    if (/^[0-9]*(?:&>|[<>])/.test(a)) { if (/[<>]$/.test(a)) i++; }   // where its output goes: redirects() looks at it
    else if (a.startsWith('--')) {
      const [name = '', value] = [a.slice(2).split('=')[0], a.includes('=') ? a.slice(a.indexOf('=') + 1) : undefined];
      if (name === 'url') addresses.push(value ?? args[++i] ?? '');
      else if (LONG.has(name)) problem = check(name, value ?? args[++i]);
      else if (!FLAGS.has(name)) problem = `curl ${a.split('=')[0]} is not allowed here`;
    } else if (/^-./.test(a)) {
      for (let k = 1; k < a.length && !problem; k++) {
        const letter = a[k]!;
        if (/[KLxEPQtUC:]/.test(letter)) problem = letter === 'L' ? 'curl -L follows a redirect to any host: read its Location and ask for that address' : `curl -${letter} is not allowed here`;
        else if (SHORT.includes(letter) && letter !== 'h') { problem = check(letter, a.slice(k + 1) || args[++i]); break; }
      }
    } else addresses.push(a);
    if (problem) return problem;
  }
  if (!addresses.length) return 'curl without an address that can be read';
  for (const url of addresses) {
    if (!/^https?:\/\//i.test(url)) return `write the whole address, with https://, not ${url.slice(0, 80)}`;
    const problem = addressProblem(url, hosts);
    if (problem) return problem;
  }
  return null;
}

/** They reach the network in ways that are not read here. */
const NETWORK = new Set(['wget', 'nc', 'ncat', 'netcat', 'socat', 'telnet', 'ftp', 'sftp', 'ssh', 'scp', 'rsync', 'httpie', 'http', 'https', 'xh', 'openssl', 'cdk', 'sam', 'serverless', 'terraform', 'vercel', 'kubectl']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'fish', 'eval', 'source', '.', 'exec', 'xargs', 'command', 'builtin', 'nohup', 'time', 'timeout', 'sudo']);
const READS = /^(?:get|describe|list|batch-get|head|filter|lookup|search|query|scan|tail|start-query|ls|test-metric-filter)(?:-|$)/;
/** Services that hand out secrets or other rights. */
const CLOSED = new Set(['secretsmanager', 'ssm', 'kms', 'iam', 'sso', 'sso-oidc', 'configure', 'cognito-identity', 'cognito-idp']);

function awsProblem(args: Words, profile: string): string | null {
  if (!profile) return 'aws needs QA_AWS_PROFILE, a profile that can only read';
  const words: string[] = [];
  const profiles: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--profile') profiles.push(args[++i] ?? '');
    else if (a.startsWith('--profile=')) profiles.push(a.slice(10));
    // Claude Code and aws both take an option cut short.
    else if (/^--(?:pro|end|ca-|no-v)/.test(a)) return `aws ${a.split('=')[0]} is not allowed here`;
    else if (words.length < 2) { if (a.startsWith('--')) { if (!a.includes('=') && !/^--(?:debug|no-|only-)/.test(a)) i++; } else words.push(a); }
  }
  const [service = '', operation = ''] = words;
  if (!profiles.length || profiles.some((p) => p !== profile)) return `aws needs --profile ${profile}`;
  if (service === 'sts') return operation === 'get-caller-identity' ? null : 'aws sts only for get-caller-identity';
  if (CLOSED.has(service)) return `aws ${service} is closed: it gives out secrets or rights`;
  // They write a file, or show the variables of a function with its secrets.
  if (/^(?:get-object|get-function|get-function-configuration|list-functions|get-session-token|get-login-password|get-authorization-token)$/.test(operation)) return `aws ${service} ${operation} is not allowed here`;
  return READS.test(operation) ? null : `aws ${service} ${operation} does not only read`;
}

/** Output may go to a file below the current folder only. */
function redirects(words: Words): string | null {
  for (const [i, w] of words.entries()) {
    const to = /^(?:[0-9]*|&)>{1,2}\|?(.*)$/s.exec(w);
    const file = to && (to[1] || words[i + 1] || '');
    if (file && !/^&[0-9-]$/.test(file) && !nearby(file)) return `output goes only below the current folder, not to ${file}`;
  }
  return null;
}

function commandProblem(line: string, { hosts, profile }: QaLimits): string | null {
  const commands = simpleCommands(line);
  if (!commands) return 'write plain commands, without $(...), backticks or here-documents';
  // s3:// names a bucket for aws; curl refuses it below.
  for (const url of urlsIn(line)) { const problem = /^s3:/i.test(url) ? null : addressProblem(url, hosts); if (problem) return problem; }
  for (const words of commands) {
    const [first = '', ...args] = words;
    const name = first.split('/').at(-1)!;
    const problem = /^[A-Za-z_]\w*=/.test(first) ? 'no variables before a command'
      : /[$]/.test(first) ? 'the command must be written out'
      : name === 'curl' ? curlProblem(args, hosts)
      : name === 'aws' ? awsProblem(args, profile)
      : name === 'printenv' ? (args.length && args.every((a) => /^QA_[A-Z0-9_]+$/.test(a)) ? null : 'printenv only for the test accounts: printenv QA_NAME')
      : ['env', 'set', 'export', 'declare', 'typeset'].includes(name) ? `${name} shows or changes the environment`
      : NETWORK.has(name) ? `${name} is not allowed here: use curl or the browser`
      : SHELLS.has(name) ? `${name} runs another command: write that one by itself` : null;
    const said = problem ?? redirects(words);
    if (said) return said;
  }
  return null;
}

// ---- a tool of an MCP server ---------------------------------------------------------------
/** mcp__NAME and mcp__NAME__* stand for all tools of that server. */
export const isGranted = (tool: string, granted: readonly string[]): boolean => granted.some((g) => {
  const all = /^mcp__.+__\*$/.test(g) ? g.slice(0, -1) : /^mcp__.+__/.test(g) ? '' : `${g}__`;
  return tool === g || (all !== '' && tool.startsWith(all));
});

function inputProblem(value: unknown, hosts: readonly string[], key = ''): string | null {
  if (typeof value === 'string') {
    for (const url of urlsIn(value)) { const problem = addressProblem(url, hosts); if (problem) return problem; }
    if (/^(?:url|uri|href)$/i.test(key) && value !== 'about:blank' && !/^(?:https?|wss?):\/\//i.test(value)) return `write the whole address, with https://, not ${value.slice(0, 80)}`;
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  for (const [k, v] of Object.entries(value)) { const problem = inputProblem(v, hosts, Array.isArray(value) ? key : k); if (problem) return problem; }
  return null;
}

/** Why this tool call is not for QA; null when it is. */
export function qaProblem(tool: string, input: unknown, limits: QaLimits): string | null {
  if (tool === 'Bash') {
    const command = (input as { command?: unknown } | undefined)?.command;
    return typeof command === 'string' ? commandProblem(command, limits) : 'a command that cannot be read';
  }
  if (!tool.startsWith('mcp__')) return null;
  return isGranted(tool, limits.granted) ? inputProblem(input, limits.hosts) : `${tool} was not granted (QA_TOOLS)`;
}
