// The human's words on an issue or pull request: who may send them, and how they are posted. They are
// never altered.
import fs from 'node:fs';
import path from 'node:path';
import { allowed, isFactoryAccount, knowAccounts, signedIn } from '../lib/accounts.ts';
import { config } from '../lib/config.ts';
import { tempDir } from '../lib/files.ts';
import { die } from '../lib/io.ts';
import { isFactoryComment } from '../lib/parked.ts';
import { oneLine, scrubSecrets } from '../lib/text.ts';

/** Reads what the options say: TEXT, or --file PATH (- for standard input) from FOLDER; null when A is an
 *  option that is neither. */
export function textOption(a: string, args: string[], folder: string): (() => string) | null {
  if (a !== '--file') return a.startsWith('--') ? null : () => a;
  const from = args.shift() || die(`${a} needs a path, or - for standard input`);
  return () => {
    try { return fs.readFileSync(from === '-' ? 0 : path.resolve(folder, from), 'utf8'); }
    catch { return die(`could not read ${from}: nothing was posted`); }
  };
}
export const unknownOption = (a: string): never =>
  die(`unknown argument: ${oneLine(a).split(/\s/)[0]} (a text that starts with -- goes through --file -)`);

/** A person's word counts only from someone in ALLOWED_AUTHORS; that of the agent also from the
 *  factory's own account. */
export function requireCountedAuthor(byAgent: boolean): void {
  const me = signedIn();
  knowAccounts();
  if (allowed(me) || (byAgent && isFactoryAccount(me))) return;
  die(isFactoryAccount(me)
    ? `gh is signed in as '${me}', the factory's own account (FACTORY_ACCOUNT), which decides nothing: what it says here would not count. Nothing was posted. A person answers on GitHub, or here with gh signed in as themselves`
    : `gh is signed in as '${me}', who is not in ALLOWED_AUTHORS (${config.ALLOWED_AUTHORS}): what it says would not count. Nothing was posted`);
}
/** A comment that the factory would not read as a person's. */
export function requireCounted(words: string): void {
  if (isFactoryComment({ body: words })) {
    die("the text holds a factory marker (<!-- factory-...) or starts like one of the factory's comments, so it would not count as yours. Nothing was posted");
  }
}
/** Your words are never altered, so a credential in them is refused, not scrubbed. Only what has the
 *  form of one: an email address or "token: comma" is ordinary text. */
export function refuseCredentials(text: string): void {
  const credentials = (t: string): number => t.match(/\[REDACTED (PRIVATE KEY|AWS KEY|TOKEN|JWT)\]/g)?.length ?? 0;
  if (credentials(scrubSecrets(text, { quiet: true })) > credentials(text)) {
    die('the text holds what looks like a key or token, and GitHub would show it: nothing was posted');
  }
}
/** A file with the comment, for gh. */
export function bodyFile(body: string): string {
  const file = path.join(tempDir('factory-words'), 'body.md');
  fs.writeFileSync(file, body);
  return file;
}
/** An HTML comment in the question must not pass for a factory marker. */
export const quotedQuestion = (asked: readonly string[]): string => (asked.length ? asked.map((l) => `> ${l.replaceAll('<!--', '&lt;!--')}\n`).join('') + '\n' : '');
