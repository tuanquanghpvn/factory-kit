'use strict';
// Runs in the container of a run, for src/container/outside.cjs.
//   inside.cjs ID COMMAND [ARG...]   COMMAND in a process group of its own, with this kit's commands on PATH;
//                                    at its end everything of that group ends too
//   inside.cjs --stop ID SECONDS     ends that group: TERM, and KILL to what is left after SECONDS
// docker exec passes no signal on, so a stop is a second docker exec.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const exists = (group) => { try { process.kill(-group, 0); return true; } catch { return false; } };
async function endGroup(group, seconds) {
  for (const [signal, wait] of [['SIGTERM', seconds * 1000], ['SIGKILL', 2000]]) {
    if (!exists(group)) return;
    try { process.kill(-group, signal); } catch { return; }
    for (const until = Date.now() + wait; exists(group) && Date.now() < until;) await new Promise((r) => setTimeout(r, 25));
  }
}
const files = (id) => { const f = path.join(os.tmpdir(), '.factory-' + id); return { pid: f, stop: f + '.stop' }; };

async function stop(id, seconds) {
  const { pid, stop: asked } = files(id);
  fs.writeFileSync(asked, '');   // for one that has not started yet
  let group = 0;
  try { group = Number(fs.readFileSync(pid, 'utf8')); } catch { return; }
  if (group > 1) await endGroup(group, seconds);
}

function run(id, [command, ...args]) {
  process.umask(0o022);   // docker exec can start with none
  process.env.PATH = path.join(__dirname, '..', '..', 'bin') + ':' + process.env.PATH;
  const { pid, stop: asked } = files(id);
  const end = (code) => { for (const f of [pid, asked]) fs.rmSync(f, { force: true }); process.exit(code); };
  if (fs.existsSync(asked)) end(143);
  const child = spawn(command, args, { stdio: 'inherit', detached: true });
  child.on('error', (e) => { process.stderr.write(command + ': ' + e.message + '\n'); end(e.code === 'ENOENT' ? 127 : 126); });
  if (!child.pid) return;
  fs.writeFileSync(pid, String(child.pid));
  child.on('exit', (code, signal) => { endGroup(child.pid, 2).then(() => end(code ?? 128 + os.constants.signals[signal])); });
  if (fs.existsSync(asked)) endGroup(child.pid, 2);
}

const [first, ...rest] = process.argv.slice(2);
if (first === '--stop') stop(rest[0], Number(rest[1])); else run(first, rest);
