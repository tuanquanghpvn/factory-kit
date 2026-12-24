// The app that the tester uses: a port of its own, ready or not, and nothing left of it.
import { inWorld, world, write } from './world.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { beforeEach, test } from 'node:test';
import { appEnv, freePort, startApp, type App } from '../../src/lib/app.ts';
import { config } from '../../src/lib/config.ts';
import { exists, sleep } from '../../src/lib/proc.ts';

// A server with a child of its own, as a dev server has. It says who they are, and which port it got.
const SERVER = write(inWorld('server.cjs'), `
const http = require('node:http'), fs = require('node:fs');
const child = require('node:child_process').spawn('sleep', ['300'], { stdio: 'ignore' });
fs.writeFileSync('pids', process.pid + ' ' + child.pid);
if (process.argv[2] === 'stubborn') process.on('SIGTERM', () => {});
const start = Date.now();
http.createServer((q, s) => {
  if (q.url === '/health' && Date.now() - start < 600) s.statusCode = 503;
  s.end('port ' + process.env.PORT + ' ' + process.env.FACTORY_APP_PORT + ' ' + (process.env.FACTORY_ENDS_WITH_CALLER ?? 'clean'));
}).listen(process.env.PORT);
console.log('listening');`);
const PIDS = inWorld('pids');
const LOG = inWorld('app.log');
const never = new Promise<void>(() => {});
const defaults = { ...config };
beforeEach(() => { fs.rmSync(PIDS, { force: true }); Object.assign(config, defaults, { APP_START_CMD: `node ${SERVER}`, APP_READY_TIMEOUT: 20 }); });

const started = (stopped = never, seconds = 60): Promise<App> => startApp({ cwd: world, log: LOG, seconds, stopped });
const pids = (): number[] => fs.readFileSync(PIDS, 'utf8').split(' ').map(Number);
async function gone(ids: number[], within = 0): Promise<boolean> {
  const until = Date.now() + within;
  while (ids.some(exists) && Date.now() < until) await sleep(50);
  return !ids.some(exists);
}
const get = (port: number, url = '/'): Promise<{ status: number; text: string }> => new Promise((resolve, reject) => {
  http.get({ host: 'localhost', port, path: url }, (res) => {
    let text = '';
    res.on('data', (d: Buffer) => { text += d.toString(); });
    res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
  }).on('error', reject);
});

test('without a ready command: ready once it listens on the port it was given', async () => {
  const app = await started();
  assert.equal(app.problem, '');
  assert.deepEqual(await get(app.port), { status: 200, text: `port ${app.port} ${app.port} clean` });
  const ids = pids();
  assert.ok(ids.length === 2 && ids.every(exists));
  await app.stop();
  assert.ok(await gone(ids), 'the server and its child');
  assert.equal(app.ended(), null, 'it did not end by itself');
  assert.equal(fs.readFileSync(LOG, 'utf8'), 'listening\n');
});
test('with a ready command: ready when that says so, and it knows the port', async () => {
  config.APP_READY_CMD = 'curl -fsS "http://localhost:$PORT/health"';
  const app = await started();
  assert.equal(app.problem, '');
  assert.equal((await get(app.port, '/health')).status, 200);
  await app.stop();
});
test('two at once get a port each', async () => {
  const [a, b] = await Promise.all([started(), started()]);
  assert.ok(!a.problem && !b.problem && a.port !== b.port);
  await Promise.all([a.stop(), b.stop()]);
});
test('a port that is taken is not offered', async () => {
  const server = net.createServer().listen(0);
  const { port } = server.address() as net.AddressInfo;
  for (let i = 0; i < 20; i++) assert.notEqual(await freePort(), port);
  server.close();
});
test('never ready: a problem after the time limit, and nothing is left', async () => {
  Object.assign(config, { APP_READY_CMD: 'false', APP_READY_TIMEOUT: 1 });
  const app = await started();
  assert.equal(app.problem, 'it was not ready after 1 s');
  const ids = pids();
  await app.stop();
  assert.ok(await gone(ids));
});
test('a ready command that hangs does not outlast the time limit', async () => {
  Object.assign(config, { APP_READY_CMD: 'sleep 300', APP_READY_TIMEOUT: 1 });
  const at = Date.now();
  const app = await started();
  assert.match(app.problem, /not ready after 1 s/);
  await app.stop();
  assert.ok(Date.now() - at < 10_000);
});
test('it ends before it is ready: its exit code, at once', async () => {
  config.APP_START_CMD = 'echo no database >&2; exit 3';
  const at = Date.now();
  const app = await started();
  assert.deepEqual([app.problem, app.ended()], ['it ended with exit code 3 before it was ready', 3]);
  assert.equal(fs.readFileSync(LOG, 'utf8'), 'no database\n');
  assert.ok(Date.now() - at < 10_000);
  await app.stop();
});
test('a start command that leaves the app in the background is no running app', async () => {
  config.APP_START_CMD = `node ${SERVER} & sleep 1`;
  config.APP_READY_CMD = 'false';
  const app = await started();
  assert.match(app.problem, /ended with exit code 0/);
  await app.stop();
  assert.ok(await gone(pids()));
});
test('an app that ends while it is used says so', async () => {
  const app = await started();
  process.kill(pids()[0]!, 'SIGKILL');
  for (let i = 0; i < 100 && app.ended() === null; i++) await sleep(50);
  assert.equal(app.ended(), 137);
  await app.stop();
});
test('an app that ignores TERM is killed', async () => {
  config.APP_START_CMD += ' stubborn';
  const app = await started();
  const ids = pids();
  await app.stop();
  assert.ok(await gone(ids));
});
test('stopped while it waits: no more waiting', async () => {
  Object.assign(config, { APP_READY_CMD: 'false', APP_READY_TIMEOUT: 60 });
  const at = Date.now();
  const app = await started(sleep(500));
  assert.equal(app.problem, 'it was stopped');
  await app.stop();
  assert.ok(Date.now() - at < 10_000 && await gone(pids()));
});
test('it does not outlive its time limit', async () => {
  config.APP_READY_TIMEOUT = 2;
  const app = await started(never, 1);
  assert.equal(app.problem, '');
  assert.ok(await gone(pids(), 15_000));
  await app.stop();
});
test('nor who started it, however that ended', async () => {
  const caller = write(inWorld('caller.ts'), `import { config } from '${import.meta.dirname}/../../src/lib/config.ts';
import { startApp } from '${import.meta.dirname}/../../src/lib/app.ts';
Object.assign(config, { APP_START_CMD: 'node ${SERVER}', APP_READY_TIMEOUT: 20 });
await startApp({ cwd: ${JSON.stringify(world)}, log: ${JSON.stringify(LOG)}, seconds: 300, stopped: new Promise(() => {}) });
console.log('ready');`);
  const child = spawn(process.execPath, [caller], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((resolve) => { child.stdout.on('data', () => resolve()); });
  const ids = pids();
  assert.ok(ids.every(exists));
  child.kill('SIGKILL');
  assert.ok(await gone(ids, 15_000));
});
test('its port goes by both names', () => assert.deepEqual(appEnv(4000), { PORT: '4000', FACTORY_APP_PORT: '4000' }));
