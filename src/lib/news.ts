// News for the sessions that listen, Telegram and the webhook.
//
// What the sessions that listen (factory loop wait --news) tell the human: <data>/news.jsonl gets
// one line for each piece of news and is never rewritten, so the number of a line is its id.
// <data>/news-told holds the last id that a session told.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.ts';
import { isDir, isFile, parseJson, readText, utc } from './files.ts';
import { kit } from './kit.ts';
import { hubRepos, loopsIn } from './loop.ts';
import { isSilent, oneLine, telegramText, type About, type State } from './news-text.ts';
import { run, which } from './proc.ts';
import { scrubSecrets } from './text.ts';

export interface News {
  id: number; at: string; kind: string; title: string; message: string; link: string | null;
  /** Only in news about an issue. */
  issue?: number; state?: State; what?: string; you?: string; next?: string;
}
/** Only whole lines: the last one may still be being written. */
const newsLines = (data: string): string[] => (readText(path.join(data, 'news.jsonl')) ?? '').split('\n').slice(0, -1);
export const newsCount = (data: string): number => newsLines(data).length;
/** From the start again when the file was removed. */
export function newsTold(data: string): number {
  const n = readText(path.join(data, 'news-told'))?.trim() ?? '';
  return /^[0-9]+$/.test(n) && Number(n) <= newsCount(data) ? Number(n) : 0;
}
/** Never backwards, since several sessions can listen. */
export function markNewsTold(data: string, id: number): void {
  if (id > newsTold(data) && id <= newsCount(data)) fs.writeFileSync(path.join(data, 'news-told'), `${id}\n`);
}
export const newsAfter = (data: string, id: number): News[] =>
  newsLines(data).flatMap((l, i) => { const n = i >= id ? parseJson<Omit<News, 'id'>>(l) : null; return n ? [{ id: i + 1, ...n }] : []; });

export interface NewsOptions {
  link?: string | undefined;
  /** Also for every other repository where the loop is on. */
  everywhere?: boolean;
  /** The issue it is about, and what goes on with it. */
  about?: About | undefined;
  /** About no issue, but the human must act on it. */
  attention?: boolean;
}
const clean = (s: string): string => oneLine(scrubSecrets(s));
/** Never stops a run, whatever it is given. */
function addNews(kind: string, title: string, message: string, { link, everywhere, about }: NewsOptions): void {
  try {
    const line = JSON.stringify({
      at: utc(), kind, title: clean(title), message: clean(message), link: link ? oneLine(link) : null,
      ...(about && { issue: about.issue, state: about.state, what: clean(about.what), you: about.you && clean(about.you), next: about.next && clean(about.next) }),
    });
    const others = everywhere ? hubRepos().filter((r) => r.data !== kit.data && loopsIn(r.key)).map((r) => r.data) : [];
    for (const d of [kit.data, ...others]) {
      if (d && isDir(d)) try { fs.appendFileSync(path.join(d, 'news.jsonl'), line + '\n'); } catch { /* the others get it */ }
    }
  } catch { /* the run goes on */ }
}
/** Work began. Only for the sessions, and Telegram without a sound. */
export function newsStarted(title: string, message: string, link?: string, about?: About): void {
  addNews('started', title, message, { link, about });
  sendTelegram(title, message, link, true, about);
}

// Telegram, set up by factory telegram setup: <hub>/telegram.conf holds the bot's token and the
// chat, a line each, for this user only.
export const telegramFile = (): string => path.join(kit.hub, 'telegram.conf');
/** The token stays out of curl's arguments, which every user of the machine can see. */
export function telegramApi<T>(token: string, method: string, seconds: number, body: unknown): { ok?: boolean; result?: T; error_code?: number } | null {
  const data = JSON.stringify(body).replaceAll('\\', '\\\\').replaceAll('"', '\\"');
  const r = run('curl', ['-sS', '-m', String(seconds), '-H', 'Content-Type: application/json', '--config', '-'],
    { input: `url = "https://api.telegram.org/bot${token}/${method}"\ndata-binary = "${data}"\n`, stderr: 'drop' });
  return parseJson(r.stdout);
}
/** Whether it was delivered. Never stops a run either. */
export function telegramSendNow(title: string, message: string, link = '', silent = false, about?: About, attention = false): boolean {
  try {
    const [token = '', chat = ''] = (readText(telegramFile()) ?? '').split('\n');
    const text = scrubSecrets(telegramText({ about, title, message, repo: kit.key.replace('__', '/'), link, attention }));
    return telegramApi(token, 'sendMessage', 10, { chat_id: chat, text: [...text].slice(0, 4000).join(''), disable_notification: silent })?.ok === true;
  } catch { return false; }
}
function sendTelegram(...message: Parameters<typeof telegramSendNow>): void {
  if (isFile(telegramFile()) && which('curl')) telegramSendNow(...message);
}

export interface NotifyOptions extends NewsOptions {
  /** Not for the sessions and Telegram: something else told them. */
  quiet?: boolean;
}
export function notify(title: string, message: string, options: NotifyOptions = {}): void {
  const { link, about, attention } = options;
  if (!options.quiet) {
    addNews('news', title, message, options);
    sendTelegram(title, message, link, about && isSilent(about.state), about, attention);
  }
  notifyWebhook(title, message, options.link);
  if (!config.NOTIFY || !which('osascript')) return;
  const text = (s: string): string => `"${s.replaceAll('\\', '\\\\').replaceAll('"', "'")}"`;
  run('osascript', ['-e', `display notification ${text(message)} with title ${text(title)}`], { stderr: 'drop' });
}

/** News of another repository than the one this command serves. */
export function notifyFor({ key, data }: { key: string; data: string }, title: string, message: string, options?: NotifyOptions): void {
  const here = { key: kit.key, data: kit.data };
  Object.assign(kit, { key, data });
  try { notify(title, message, options); } finally { Object.assign(kit, here); }
}

/** POST to NOTIFY_WEBHOOK, for a phone. A Slack incoming webhook gets {"text": ...}; anything else
 *  (ntfy.sh, a self-hosted ntfy) gets the plain text, with the title and link as ntfy headers.
 *  Secrets are scrubbed; a failure never stops a run. */
function notifyWebhook(title: string, message: string, link = ''): void {
  const url = config.NOTIFY_WEBHOOK;
  if (!url || !which('curl')) return;
  const [t, m] = [scrubSecrets(title), scrubSecrets(message)];
  const post = (headers: string[], input: string): void => {
    run('curl', ['-fsS', '-m', '10', ...headers.flatMap((h) => ['-H', h]), '--data-binary', '@-', url], { input, stderr: 'drop' });
  };
  if (url.startsWith('https://hooks.slack.com/')) post(['Content-Type: application/json'], JSON.stringify({ text: `*${t}*  ${m}${link ? `  ${link}` : ''}` }));
  else post([`Title: ${t}`, ...(link ? [`Click: ${link}`] : [])], m + (link ? `\n${link}` : ''));
}
