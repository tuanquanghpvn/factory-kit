'use strict';
// outside.cjs SECONDS CONTAINER ID INSIDE DOCKER_ARG... : on this machine, in the place of a program that
// runs in the container of a run: docker with these arguments, whose input, output and exit code are its
// own. TERM, INT or HUP stops the program in there (INSIDE: where src/container/inside.cjs is), which gets
// SECONDS to end by itself.
const { spawn } = require('node:child_process');
const os = require('node:os');

const [seconds, container, id, inside, ...args] = process.argv.slice(2);
// In a session of its own: what stops this program must reach the one in there first.
const child = spawn('docker', args, { stdio: 'inherit', detached: true });
let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => {
  if (stopping) return;
  stopping = true;
  const stop = spawn('docker', ['exec', container, 'node', inside, '--stop', id, seconds], { stdio: 'ignore', detached: true });
  const done = () => { setTimeout(() => child.kill('SIGKILL'), 1000); };
  stop.on('exit', done).on('error', done);
});
child.on('error', () => process.exit(127));
child.on('exit', (code, signal) => process.exit(stopping ? 143 : code ?? 128 + os.constants.signals[signal]));
