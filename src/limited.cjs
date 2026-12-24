'use strict';
// limited.cjs SECONDS STATUS_FILE COMMAND [ARG...] : runs COMMAND in a process group of its own,
// for at most SECONDS, and ends that whole group with it. Only a child that made a session of its
// own can go on. A process of its own, in the group of who called it: as long as the command
// runs, that group is seen to be alive, also when the caller itself was killed.
// While it runs its own pid is in STATUS_FILE.pid: TERM, INT or HUP to that pid stops the
// command too. At the end STATUS_FILE holds "RC SECONDS_TAKEN": RC is the command's own
// (128 + N when signal N ended it), 124 after the time limit, 143 when stopped. STATUS_FILE.ended
// has RC a little earlier: as soon as COMMAND itself ended, before the rest of its group is gone.
// With FACTORY_ENDS_WITH_CALLER=1 it also stops the command when the caller is gone, however that
// ended: for what is of no use to anyone else, such as a running app.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');

const [seconds, status, ...command] = process.argv.slice(2);
if (!command.length) { process.stderr.write('usage: limited.cjs SECONDS STATUS_FILE COMMAND [ARG...]\n'); process.exit(2); }
const writeFile = (file, text) => { fs.writeFileSync(file + '.tmp', text + '\n'); fs.renameSync(file + '.tmp', file); };

const caller = process.env.FACTORY_ENDS_WITH_CALLER === '1' ? process.ppid : 0;
delete process.env.FACTORY_ENDS_WITH_CALLER;   // for this process only

// The first end counts.
let rc = null;
let ending = false;
const start = Date.now();
for (const f of [status, status + '.ended']) fs.rmSync(f, { force: true });
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => end(143));
writeFile(status + '.pid', process.pid);

const child = spawn(command[0], command.slice(1), { stdio: 'inherit', detached: true });
child.on('error', () => { rc ??= 127; finish(); });
child.on('exit', (code, signal) => end(code ?? 128 + os.constants.signals[signal]));
const timer = setTimeout(() => end(124), Number(seconds) * 1000);
if (caller) setInterval(() => { if (process.ppid !== caller) end(143); }, 500);

const alive = () => { try { process.kill(-child.pid, 0); return true; } catch { return false; } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// After a normal end too: what the command left running. TERM, then KILL to what is left after 5 s.
async function end(code) {
  rc ??= code;
  if (ending || !child.pid) return;
  ending = true;
  clearTimeout(timer);
  writeFile(status + '.ended', rc);
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    if (!alive()) break;
    try { process.kill(-child.pid, signal); } catch { break; }
    for (let i = 0; i < 100 && alive(); i++) await wait(i < 10 ? 5 : 50);
  }
  finish();
}
function finish() {
  writeFile(status, rc + ' ' + Math.floor((Date.now() - start) / 1000));
  for (const f of ['.pid', '.ended']) fs.rmSync(status + f, { force: true });
  process.exit(rc);
}
