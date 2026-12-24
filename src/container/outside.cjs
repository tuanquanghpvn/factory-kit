'use strict';
// outside.cjs SECONDS CONTAINER ID INSIDE DOCKER_ARG... : on this machine, in the place of a program that
// runs in the container of a run: docker with these arguments, whose input, output and exit code are its
// own. TERM, INT or HUP stops the program in there (INSIDE: where src/container/inside.cjs is), which gets
// SECONDS to end by itself.
const { spawn } = require('node:child_process');
const os = require('node:os');

const [seconds, container, id, inside, ...args] = process.argv.slice(2);
let child = null;
let stopping = false;
// Before anything starts: a stop that comes meanwhile would end only this program, and not the one in there.
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => {
  if (stopping) return;
  stopping = true;
  if (!child) return;
  const stop = spawn('docker', ['exec', container, 'node', inside, '--stop', id, seconds], { stdio: 'ignore', detached: true });
  const done = () => { setTimeout(() => child.kill('SIGKILL'), 1000); };
  stop.on('exit', done).on('error', done);
});
// Later, so that a signal of before is heard first.
setImmediate(() => setImmediate(() => {
  if (stopping) process.exit(143);
  // In a session of its own: what stops this program must reach the one in there first.
  child = spawn('docker', args, { stdio: 'inherit', detached: true });
  child.on('error', () => process.exit(127));
  child.on('exit', (code, signal) => process.exit(stopping ? 143 : code ?? 128 + os.constants.signals[signal]));
}));
