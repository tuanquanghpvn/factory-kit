// Where the loop is on, and its pause. State: <hub>/watch/ (watch.log, last-tick.json, paused-until,
// budget-notified, tick.lock).
import fs from 'node:fs';
import path from 'node:path';
import { isFile, now, readText, remove, utc, writeAtomic } from '../lib/files.ts';
import { die, log } from '../lib/io.ts';
import { enterRepo, fcmd, kit, requireSetup } from '../lib/kit.ts';
import { goneRepos, hubRepos, loopsIn, pauseWatch, type HubRepo } from '../lib/loop.ts';
import { run } from '../lib/proc.ts';
import { linesOf } from '../lib/text.ts';

/** A file of the watch. */
export const inWatch = (...parts: string[]): string => path.join(kit.hub, 'watch', ...parts);
export const watchLog = (message: string): void => {
  fs.mkdirSync(inWatch(), { recursive: true });
  fs.appendFileSync(inWatch('watch.log'), `${utc()} ${message}\n`);
};

/** WATCH in the config of the repository with this data folder. */
function setWatch(data: string, on: boolean): void {
  const file = path.join(data, 'config.conf');
  const others = linesOf(readText(file) ?? '').filter((l) => !l.startsWith('WATCH='));
  writeAtomic(file, [...others, `WATCH=${on}`].join('\n') + '\n');
}
export function turnOn(): void {
  enterRepo();
  requireSetup();
  remove(stopNowFile(kit.data));
  setWatch(kit.data, true);
  removeOldSchedule();
  watchLog(`on: ${kit.key}`);
}
/** NOW: also what a check that is under way has just started ends (stopAsked). */
export function turnOff(now = false): void {
  removeOldSchedule();
  enterRepo();
  requireSetup();
  if (now) fs.writeFileSync(stopNowFile(kit.data), `${utc()}\n`);
  else remove(stopNowFile(kit.data));
  setWatch(kit.data, false);
  watchLog(`off: ${kit.key}`);
}
export function turnOffEverywhere(): void {
  removeOldSchedule();
  for (const r of [...hubRepos(), ...goneRepos()]) setWatch(r.data, false);
  watchLog('off: every repository');
}
/** Until 5.0.0 a LaunchAgent (macOS) or a cron line made the checks. Can go once nobody updates from
 *  there any more. */
function removeOldSchedule(): void {
  const id = 'com.factory-kit.watch';
  const plist = path.join(process.env['FACTORY_LAUNCH_AGENTS_DIR'] || path.join(process.env['HOME'] ?? '', 'Library', 'LaunchAgents'), `${id}.plist`);
  if (isFile(plist)) {
    run(process.env['FACTORY_LAUNCHCTL'] || 'launchctl', ['bootout', `gui/${process.getuid?.()}/${id}`], { stderr: 'drop' });
    remove(plist);
    log(`removed the loop's old schedule (${plist})`);
  }
  const cron = readText(inWatch('schedule-cron'));
  if (cron !== null) log(`remove this line from your crontab (crontab -e): ${cron.trim()}`);
  remove(inWatch('schedule'));
  remove(inWatch('schedule-cron'));
}

export const UNTIL_RESUMED = 9999999999;
/** MINUTES as typed; '': until resume. */
export function pause(minutes = ''): void {
  if (/[^0-9]/.test(minutes)) die('pause takes minutes');
  if (minutes) {
    pauseWatch(now() + Number(minutes) * 60, `paused by you for ${minutes} min`);
    log(`paused for ${minutes} minutes`);
  } else {
    pauseWatch(UNTIL_RESUMED, 'paused by you');
    log(`paused until: ${fcmd('loop')} resume`);
  }
  watchLog(`pause ${minutes}`);
}
export function resume(): void {
  remove(inWatch('paused-until'));
  log('resumed');
  watchLog('resume');
}
// ---- stopped while a check goes on -----------------------------------------------------------
/** Why the loop is paused after factory stop. */
export const STOPPED = 'stopped with factory stop';
export const STOPPED_NOW = `${STOPPED} --now`;
/** Is there after factory loop stop --now, until the loop is on again. */
const stopNowFile = (data: string): string => path.join(data, 'loop-stop-now');
/** What factory stop, or factory loop stop in that repository, asks of what a check has only just started: to end now,
 *  or to finish. Null: nobody asked. */
export function stopAsked({ key, data }: Pick<HubRepo, 'key' | 'data'>): 'now' | 'finish' | null {
  const reason = pausedNow()?.reason;
  if (reason === STOPPED_NOW) return 'now';
  if (!loopsIn(key)) return isFile(stopNowFile(data)) ? 'now' : 'finish';
  return reason === STOPPED ? 'finish' : null;
}
/** Why a check may start nothing more in that repository since it began; '' when it may. */
export function heldNow(key: string): string {
  const paused = pausedNow();
  return paused ? `paused: ${paused.reason}` : loopsIn(key) ? '' : 'the loop was turned off';
}
/** The pause that holds now: until when (epoch), and why. */
export function pausedNow(): { until: number; reason: string } | null {
  const [until = '', reason = ''] = (readText(inWatch('paused-until')) ?? '').split('\n');
  return Number(until) > now() ? { until: Number(until), reason } : null;
}