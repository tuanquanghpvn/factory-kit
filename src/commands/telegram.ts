// factory-telegram - get the factory's news on Telegram: set it up, test it, or turn it off.
//
//   factory telegram setup    connects a Telegram bot of yours to this machine. In Telegram, send
//                             /newbot to @BotFather first: it gives you the bot's token. This asks
//                             for the token (not shown), then prints a link where you press Start
//   factory telegram test     sends a test message
//   factory telegram off      forgets the bot and the chat
//
// Every repository on this machine then sends its news there: titles and links, never the text of
// a question. No Claude session has to be open. Use a bot of its own: another program that reads
// the same bot's messages would take the Start away.
// State: ~/.factory-hub/telegram.conf (token and chat, readable by you only).

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { loadConfig } from '../lib/config.ts';
import { isFile, now, remove } from '../lib/files.ts';
import { die, err, out, say, usage } from '../lib/io.ts';
import { fcmd, kit } from '../lib/kit.ts';
import { telegramApi, telegramFile, telegramSendNow } from '../lib/news.ts';
import { requireCommands, sleep } from '../lib/proc.ts';

export default function telegram([command = '']: string[]): void | Promise<void> {
  if (['', '-h', '--help', 'help'].includes(command)) return out(usage(import.meta.filename));
  loadConfig();
  requireCommands('curl');
  switch (command) {
    case 'setup': return setup();
    case 'test':
      if (!isFile(telegramFile())) die(`Telegram is not set up: ${fcmd('telegram')} setup`);
      if (!telegramSendNow('Factory: test', 'Telegram works.')) die(`Telegram did not take the message. Set it up again: ${fcmd('telegram')} setup`);
      return say('Sent.');
    case 'off':
      remove(telegramFile());
      return say('Telegram is off on this machine.');
    default: die(`unknown command: ${command} (setup, test, off)`);
  }
}

async function setup(): Promise<void> {
  const token = (await readHidden('Bot token from @BotFather (not shown while you paste it): ') ?? die('no token given')).replace(/\s/g, '');
  if (!/^[0-9]+:[A-Za-z0-9_-]{30,}$/.test(token)) die('that is not a bot token (it looks like 123456789:AA...)');
  const me = telegramApi<{ username?: string }>(token, 'getMe', 15, {}) ?? die('could not reach Telegram');
  const bot = me.ok ? me.result?.username : undefined;
  if (!bot) die('Telegram does not accept this token');
  // Anyone can write to a bot. Only the chat that sends this code is yours.
  const code = randomBytes(12).toString('hex');
  say(`Open this link and press Start: https://t.me/${bot}?start=${code}`);
  save(token, await chatThatSends(token, `/start ${code}`));
  if (!telegramSendNow('Factory: connected', 'News from this machine comes here.')) {
    die(`connected, but the test message did not arrive: ${fcmd('telegram')} test`);
  }
  say('Connected. A test message is on its way.');
}
/** For this user only, also while it is written. */
function save(token: string, chat: number): void {
  const tmp = `${telegramFile()}.tmp`;
  fs.mkdirSync(kit.hub, { recursive: true });
  remove(tmp);
  fs.writeFileSync(tmp, `${token}\n${chat}\n`, { mode: 0o600 });
  fs.renameSync(tmp, telegramFile());
}

interface Update { update_id: number; message?: { text?: string; chat: { id: number; type: string } } }
async function chatThatSends(token: string, text: string): Promise<number> {
  const end = now() + Number(process.env['FACTORY_TELEGRAM_WAIT'] || 300);
  let offset = 0;
  while (now() < end) {
    const r = telegramApi<Update[]>(token, 'getUpdates', 30, { offset, timeout: 20, allowed_updates: ['message'] });
    if (r?.error_code === 409) die('another program uses this bot: make a new one with @BotFather');
    if (!r?.ok) { await sleep(2000); continue; }
    const updates = r.result ?? [];
    const mine = updates.find(({ message: m }) => m?.text === text && m.chat.type === 'private');
    if (mine?.message) return mine.message.chat.id;
    offset = Math.max(offset, ...updates.map((u) => u.update_id + 1));
  }
  return die('nobody pressed Start in time; run it again');
}

/** One line of stdin, null at its end; from a terminal without showing it. */
async function readHidden(prompt: string): Promise<string | null> {
  const terminal = process.stdin.isTTY === true;
  if (terminal) err(prompt);
  const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() });
  const input = createInterface({ input: process.stdin, output: nowhere, terminal });
  const line = await new Promise<string | null>((resolve) => {
    input.once('line', resolve);
    input.once('close', () => resolve(null));
    input.once('SIGINT', () => { err('\n'); process.exit(130); });
  });
  input.close();
  if (terminal) err('\n');
  return line;
}
