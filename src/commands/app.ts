// factory-app - start the app of this repository as the tester does, and stop it again.
//
//   factory app                       start it, wait until it is ready, stop it
//   factory app -- COMMAND [ARG...]   and run COMMAND while it runs, with its port in PORT
//                                     and FACTORY_APP_PORT
//
// To try APP_START_CMD and APP_READY_CMD (.factory/config.conf) on your own checkout before the
// tester relies on them. When the app does not get ready, the end of what it printed is shown.
//
// Exit codes: 0 it got ready (and COMMAND gave 0), 1 it did not, else that of COMMAND.
import path from 'node:path';
import { appEnv, startApp } from '../lib/app.ts';
import { config, loadConfig } from '../lib/config.ts';
import { readText, tempDir } from '../lib/files.ts';
import { die, log, out, say, usage } from '../lib/io.ts';
import { exitCode, git, start } from '../lib/proc.ts';
import { linesOf } from '../lib/text.ts';

export default async function app(args: string[]): Promise<number> {
  if (args[0] === '-h' || args[0] === '--help') { out(usage(import.meta.filename)); return 0; }
  if (args.length && args[0] !== '--') die(`unknown argument: ${args[0]} (a command to run goes after --)`);
  const [command, ...rest] = args.slice(1);
  loadConfig();
  if (!config.APP_START_CMD) die('APP_START_CMD is not set, in .factory/config.conf or in the hub: there is no app to start');
  const cwd = git(['rev-parse', '--show-toplevel']) ?? die('not inside a git repository');

  let signal: NodeJS.Signals | null = null;
  const { promise: stopped, resolve } = Promise.withResolvers<void>();
  for (const name of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(name, () => { signal ??= name; resolve(); });

  const printed = path.join(tempDir('factory-app'), 'app.log');
  log(`starting: ${config.APP_START_CMD}`);
  const started = Date.now();
  const running = await startApp({ cwd, log: printed, seconds: config.TESTER_TIMEOUT, stopped });
  let code = 1;
  try {
    if (!running.problem) {
      say(`the app is ready on port ${running.port}, after ${Math.round((Date.now() - started) / 1000)} s`);
      code = command ? await Promise.race([start(command, rest, { cwd, stdin: 'inherit', stdout: 'inherit', stderr: 'inherit', env: appEnv(running.port) }).done, stopped.then(() => 1)]) : 0;
    }
  } finally { await running.stop(); }
  if (signal) return exitCode(null, signal);
  if (running.problem) {
    say(linesOf(readText(printed) ?? '').slice(-30).join('\n'));
    log(`the app does not start: ${running.problem}`);
  } else log('stopped');
  return code;
}
