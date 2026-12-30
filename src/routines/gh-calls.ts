// What the command of a routine reads with gh, as far as its text says: whether an outsider can have written it.

/** The events of GitHub Actions that only someone who may push starts. */
const EVENTS: readonly string[] = ['push', 'schedule', 'workflow_dispatch'];
/** The options of gh run list; --repo is none of them, since others push to another repository. */
const WITH_VALUE = ['--branch', '-b', '--commit', '-c', '--created', '--event', '-e', '--jq', '-q', '--json', '--limit', '-L', '--status', '-s', '--template', '-t', '--user', '-u', '--workflow', '-w'];
const ALONE = ['--all', '-a'];

/** fixed: it stays one word, and this one, when the shell reads it. */
interface Word { text: string; fixed: boolean }
/** The words of the command from AT to its end, without redirections. Null when that takes more of a shell than this. */
function wordsFrom(text: string, at: number): Word[] | null {
  const words: Word[] = [];
  let [word, redirect]: [Word | null, boolean] = [null, false];
  const add = (c: string, fixed = true): void => { word = { text: (word?.text ?? '') + c, fixed: (word?.fixed ?? true) && fixed }; };
  const end = (): void => {
    if (word && !redirect) words.push(word);
    if (word) redirect = false;
    word = null;
  };
  // A $ that the shell leaves as it is must not look like a variable.
  const plain = (c: string): void => add(c === '$' ? '\0' : c);
  for (let i = at; i < text.length; i++) {
    const c = text[i]!;
    if (c === "'") {
      const to = text.indexOf("'", i + 1);
      if (to < 0) return null;
      add(text.slice(i + 1, to).replaceAll('$', '\0'));
      i = to;
    } else if (c === '"') {
      add('');
      for (i++; text[i] !== '"'; i++) {
        if (i >= text.length || text[i] === '`' || text.startsWith('$(', i)) return null;
        if (text[i] === '\\') plain(text[++i] ?? ''); else add(text[i]!);
      }
    } else if (c === '\\') plain(text[++i] ?? '');
    else if (c === ' ' || c === '\t') end();
    else if (c === '(' || c === '`') return null;
    else if (c === '<' || c === '>' || (c === '&' && text[i + 1] === '>')) {
      if (word && !/^\d+$/.test((word as Word).text)) end();   // 2> is no word
      word = null;
      if (text.startsWith('<<', i)) return null;
      while (/[<>&|]/.test(text[i + 1] ?? '')) i++;
      redirect = true;
    } else if (/[;|&)\n]/.test(c) || (c === '#' && !word)) break;
    else add(c, !/[$*?[{~]/.test(c));
  }
  end();
  return words;
}

const spaces = '[ \\t]+';
/** At AT, the variable NAME has one of the events: AT is in the body of a loop over them, and nothing else sets it. */
function isLoopedEvent(text: string, at: number, name: string): boolean {
  const loops = [...text.matchAll(new RegExp(`(?:^|[;\\n(&|{]|\\b(?:do|then|else)\\b)[ \\t]*for${spaces}${name}${spaces}in${spaces}([^\\n;]*)[;\\n]\\s*do\\b`, 'g'))];
  if (loops.length !== [...text.matchAll(new RegExp(`\\bfor\\s+${name}\\b`, 'g'))].length) return false;
  if (!loops.every((l) => l[1]!.trim().split(/[ \t]+/).every((w) => EVENTS.includes(w)))) return false;
  if (new RegExp(`(?<![-\\w.$])${name}(?:\\[[^\\]\\n]*\\])?(?::?[+?-]?|\\+)=(?!=)|\\b(?:read|mapfile|readarray|unset|local|declare|typeset|export|readonly|getopts|let|select|printf\\s+-v)\\b[^\\n;|&]*\\b${name}\\b`).test(text)) return false;
  return loops.some((l) => {
    const from = l.index + l[0].length;
    if (from > at) return false;
    let depth = 1;
    for (const [word] of text.slice(from, at).matchAll(/(?:^|[;\n(&|{])\s*do\b|\bdone\b/g)) {
      depth += word === 'done' ? -1 : 1;
      if (!depth) return false;
    }
    return true;
  });
}
/** gh run list with these options lists only runs of the events above. */
function listsOurRuns(options: readonly Word[], isEvent: (w: Word) => boolean): boolean {
  let events = 0;
  for (let i = 0; i < options.length; i++) {
    const { text, fixed } = options[i]!;
    const [, name = text, given] = /^(--[a-z]+)=([^]*)$/.exec(text) ?? [];
    if (ALONE.includes(text)) continue;
    if (!WITH_VALUE.includes(name)) return false;
    const value = given === undefined ? options[++i] : { text: given, fixed };
    if (!value) return false;
    if (name === '--event' || name === '-e') {
      if (!isEvent(value)) return false;
      events++;
    } else if (!value.fixed && value.text !== '$BASE_BRANCH') return false;
  }
  return events > 0;
}

/** Whether each gh in COLLECT is "gh run view", or "gh run list" of events that no outsider can start. False when that cannot
 *  be told. It knows only the text: not what a script does that is called there. */
export function readsOnlyOurRuns(collect: string): boolean {
  // A comment with a quote or a $ in it may be none.
  const text = collect.replaceAll('\r', '').replace(/^[ \t]*#[^'"`$\n]*$/gm, '').replace(/\\\n/g, ' ');
  // Also in capitals, which some file systems do not tell apart.
  const calls = [...text.matchAll(/\bgh\b/gi)];
  const hidden = text.replace(/['"\\]/g, '').match(/\bgh\b/gi)?.length ?? 0;
  if (!calls.length && !hidden) return true;
  if (hidden > calls.length || /\bGH_(?:REPO|HOST)\b/.test(text)) return false;
  return calls.every(({ index }) => {
    const at = index + 2;
    const words = /\s/.test(text[at] ?? '') ? wordsFrom(text, at) : null;
    if (words?.[0]?.text !== 'run') return false;
    const options = words.slice(2);
    if (words[1]?.text === 'view') return !options.some((o) => /^(?:--repo|-[a-zA-Z]*R)/.test(o.text));
    return words[1]?.text === 'list' && listsOurRuns(options, (w) => {
      const variable = /^\$(?:(\w+)|\{(\w+)\})$/.exec(w.text);
      return variable ? isLoopedEvent(text, index, variable[1] ?? variable[2]!) : w.fixed && EVENTS.includes(w.text);
    });
  });
}
