// Runs one command: loads it, and turns how it ends into an exit code.
import { Exit, err } from './io.ts';
import { cleanup } from './files.ts';

export async function main(name: string, args: string[]): Promise<void> {
  let code = 0;
  try {
    const command: { default: (args: string[]) => number | void | Promise<number | void> } =
      await import(`../commands/${name}.ts`);
    code = (await command.default(args)) ?? 0;
  } catch (e) {
    if (e instanceof Exit) code = e.code;
    else {
      err(`[factory] error: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
      code = 1;
    }
  }
  cleanup();
  process.exit(code);
}
