// factory-plan - task contracts: the fenced yaml task lists in this repository's plans.
//
//   factory plan validate [FILE...]   check every contract (default: the plans that
//                                     CONTRACT_GLOBS names); exit 1 on an error
//   factory plan list [--json]        the contracts: id, risk, dependencies, plan
//   factory plan show FILE#ID         one contract, as the issue will carry it
//
// The format (software-factory's): docs/plans/README.md, written by `factory init --shared`,
// and docs/running.md#issues-and-task-contracts.
import fs from 'node:fs';
import path from 'node:path';
import { config, loadConfig, words } from '../lib/config.ts';
import { checkPlans, contractYaml, problemLines, readContract, type Plans } from '../lib/contracts.ts';
import { isFile } from '../lib/files.ts';
import { die, err, log, out, say, usage } from '../lib/io.ts';
import { kit } from '../lib/kit.ts';

/** The plans that CONTRACT_GLOBS names, without READMEs and hidden files. As in a shell, ** is no more than *. */
const planFiles = (): string[] => words(config.CONTRACT_GLOBS)
  .flatMap((glob) => fs.globSync(glob.replaceAll('**', '*')).filter((f) => isFile(f) && !path.basename(f).startsWith('.')).sort())
  .filter((f) => !['README.md', 'readme.md'].includes(path.basename(f)));

const summary = ({ contracts }: Plans): string => contracts.map(({ fields, plan }) =>
  `${fields.id}\t${fields.risk}\tdepends on: ${[fields.depends_on ?? []].flat().join(', ') || '-'}\t${plan}\n`).join('');

function validate(files: string[]): number {
  if (!files.length) {
    files = planFiles();
    if (!files.length) { log(`no plans match CONTRACT_GLOBS="${config.CONTRACT_GLOBS}" in ${process.cwd()}`); return 0; }
  }
  const plans = checkPlans(files);
  out(summary(plans));
  err(`${problemLines(plans)}${plans.contracts.length} contract(s), ${plans.errors.length} error(s), ${plans.warnings.length} warning(s)\n`);
  return plans.errors.length ? 1 : 0;
}

function list(json: boolean): number {
  const plans = checkPlans(planFiles());
  if (!json) { out(summary(plans)); return 0; }
  say(JSON.stringify(plans.contracts.map(({ fields, plan }) => ({ ...fields, plan })), null, 2));
  return plans.errors.length ? 1 : 0;
}

function show(name: string): number {
  const [, file, id] = /^([^#]+)#(.+)$/.exec(name) ?? die('usage: factory plan show FILE#ID');
  const found = readContract(file!, id!);
  err(problemLines(found));
  if (!found.contract) return 1;
  out(contractYaml(found.contract));
  return 0;
}

export default function plan([command = 'validate', ...args]: string[]): number {
  if (['-h', '--help', 'help'].includes(command)) { out(usage(import.meta.filename)); return 0; }
  loadConfig();
  // Plans that are named are read from here, the others from the main checkout.
  if (kit.repo && (command === 'list' || (command === 'validate' && !args.length))) process.chdir(kit.repo);
  switch (command) {
    case 'validate': return validate(args);
    case 'list': return list(args[0] === '--json');
    case 'show': return show(args.length === 1 ? args[0]! : '');
    default: return die(`unknown command: ${command} (validate, list, show)`);
  }
}
