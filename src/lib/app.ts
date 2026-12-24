// The repository's app, started for a while (APP_START_CMD): for the tester, and by factory app.
import net from 'node:net';
import path from 'node:path';
import { config } from './config.ts';
import { remove, tempDir } from './files.ts';
import { limitedCommand, sleep, start, stopLimited } from './proc.ts';

export interface App {
  port: number;
  /** '' when it is ready, else what went wrong. */
  problem: string;
  /** Its exit code when it ended by itself, else null. */
  ended(): number | null;
  /** Ends its whole process group, and waits until it is gone. To be called whatever happened. */
  stop(): Promise<void>;
}
export interface AppOptions {
  cwd: string;
  log: string;              // the file for what it prints
  seconds: number;          // it runs at most that long after it was ready
  stopped: Promise<void>;   // the caller was asked to stop: no more waiting
}

/** What the app, the ready command and who uses the app find in their environment. */
export const appEnv = (port: number): Record<string, string> => ({ PORT: String(port), FACTORY_APP_PORT: String(port) });

/** A port that nothing uses now, on any address of this machine. */
export const freePort = (): Promise<number> => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.on('error', reject);
  server.listen(0, () => {
    const { port } = server.address() as net.AddressInfo;
    server.close(() => resolve(port));
  });
});
const listening = (port: number): Promise<boolean> => new Promise((resolve) => {
  const socket = net.connect({ host: 'localhost', port });
  const end = (answer: boolean) => (): void => { socket.destroy(); resolve(answer); };
  socket.setTimeout(1000, end(false));
  socket.on('connect', end(true));
  socket.on('error', end(false));
});

/** Starts APP_START_CMD with a free port of its own, in a process group of its own, and waits until it is
 *  ready: APP_READY_CMD gives 0, or without one something listens on the port. */
export async function startApp({ cwd, log, seconds, stopped }: AppOptions): Promise<App> {
  const port = await freePort();
  const env = appEnv(port);
  const dir = tempDir('factory-app');
  const limit = config.APP_READY_TIMEOUT;
  // Also when this process is killed, nothing of the app stays.
  const app = start(...limitedCommand(limit + seconds, path.join(dir, 'status'), ['bash', '-c', config.APP_START_CMD]),
    { cwd, stdout: log, env: { ...env, FACTORY_ENDS_WITH_CALLER: '1' } });
  let code: number | null = null;
  let over = false;   // stopped, by the caller or below
  const gone = app.done.then((c) => { if (!over) code = c; });
  const interrupted = stopped.then(() => { over = true; });

  /** Whether the ready command gives 0. One that hangs is started again after a while. */
  const readyCommand = async (left: number): Promise<boolean> => {
    const check = start(...limitedCommand(Math.max(1, Math.min(30, Math.ceil(left / 1000))), path.join(dir, 'ready'), ['bash', '-c', config.APP_READY_CMD]), { cwd, env });
    const answer = await Promise.race([check.done, gone, interrupted]);
    await stopLimited(check);
    return answer === 0;
  };
  const until = Date.now() + limit * 1000;
  let ready = false;
  while (!ready && code === null && !over && Date.now() < until) {
    ready = config.APP_READY_CMD ? await readyCommand(until - Date.now()) : await listening(port);
    // An app that ended is not ready, whoever answered on its port.
    await Promise.race([sleep(250), gone, interrupted]);
  }
  const problem = code !== null ? `it ended with exit code ${String(code)} before it was ready`
    : over ? 'it was stopped' : ready ? '' : `it was not ready after ${limit} s`;
  return {
    port, problem, ended: () => code,
    stop: async () => { over = true; await stopLimited(app); remove(dir); },
  };
}
