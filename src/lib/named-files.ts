// Which files of the repository a command runs or reads, as far as its text says: these decide what the
// command answers, so an attempt at a goal may not change them.
import { parseJson } from './files.ts';
import { git } from './proc.ts';

export interface Named {
  files: string[];
  /** Commands that name no file of the repository: what they run is not known. */
  silent: string[];
  /** Words that look like a file and are none: [word, command]. */
  missing: [word: string, command: string][];
}

const RUNNERS = ['npm', 'pnpm', 'yarn', 'bun'];
const wordsOf = (command: string): string[] => command.split(/[\s'"`;|&()<>=,$]+/).filter(Boolean).map((w) => w.replace(/^\.\//, ''));

/** The commands behind the scripts of package.json that this one calls. */
function scriptsIn(words: readonly string[], scripts: Readonly<Record<string, string>>): string[] {
  return words.flatMap((word, i) => {
    if (!RUNNERS.includes(word)) return [];
    const name = words.slice(i + 1).find((w) => !w.startsWith('-') && w !== 'run' && w !== 'run-script') ?? '';
    return [`pre${name}`, name, `post${name}`].filter((s) => Object.hasOwn(scripts, s)).map((s) => String(scripts[s]));
  });
}

/** At the commit REF. */
export function namedFiles(commands: readonly string[], ref: string): Named {
  const scripts = parseJson<{ scripts?: Record<string, string> } | null>(git(['show', `${ref}:package.json`]) ?? '')?.scripts ?? {};
  const isFile = (word: string): boolean => !word.startsWith('-') && !word.startsWith('/') && git(['cat-file', '-t', `${ref}:${word}`]) === 'blob';
  const found: Named = { files: [], silent: [], missing: [] };
  for (const command of commands) {
    const seen = new Set([command]);
    let any = false;
    for (const line of seen) {   // it grows while it is read
      const words = wordsOf(line);
      for (const word of words) {
        if (isFile(word)) { any = true; if (!found.files.includes(word)) found.files.push(word); }
        else if (/^[\w@.][\w@./-]*\.(?:[cm]?[jt]s|sh|py|rb|pl|php|lua|json|ya?ml|toml)$/.test(word)) found.missing.push([word, command]);
      }
      for (const script of scriptsIn(words, scripts)) seen.add(script);
    }
    if (!any) found.silent.push(command);
  }
  return found;
}
