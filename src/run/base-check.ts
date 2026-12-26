// Step 8a: a change whose checks are green is tried on the base branch as it is now, merged in the side worktree. A
// merge that is clean in git can still break a test. The branch itself gets no merge.
import { config } from '../lib/config.ts';
import { log } from '../lib/io.ts';
import { commitMerged, isAncestor, mergeTree } from '../lib/merges.ts';
import { fence, firstFew } from '../lib/text.ts';
import { putSide, sideAllowed } from './side.ts';
import { gatesIn, headOf, inRun, roundName, sha12, stopPoint, tail, textOf, type BaseTry, type Run } from './run.ts';
import { baseTip } from './worktree.ts';

/** Stacked pull requests are factory restack's. */
export const baseCheckDue = (r: Run): boolean => config.BASE_CHECK && !r.stackedOn && sideAllowed(r);

/** With 'revise' the agent's feedback is set. Everything else lets the run go on, with what a person has to know
 *  in the notes. */
export async function baseCheck(r: Run): Promise<'go' | 'revise'> {
  const known = r.baseCheck;
  known.checked = '';
  known.notes = [];
  const tip = await baseTip(r);
  if (!tip) return settle(r, '', notTried(`\`${r.base}\` could not be fetched`));
  const head = headOf(r);
  if (isAncestor(tip, head, r.worktree)) { log(`  the branch has ${r.base}@${sha12(tip)} already`); return 'go'; }
  const pair = `${head} ${tip}`;
  const before = known.tried.get(pair);
  if (before) log('  tried before, with the same commits');
  const tried = before ?? await tryOn(r, head, tip);
  if (tried.result !== 'unknown') known.tried.set(pair, tried);   // what kept it from being told may be over next time
  return settle(r, tip, tried);
}

function settle(r: Run, tip: string, { result, text }: BaseTry): 'go' | 'revise' {
  log(`  on ${r.base}${tip && `@${sha12(tip)}`}: ${result}`);
  if (result === 'green') r.baseCheck.checked = tip;
  else if (result === 'red-base-green') { r.agent.feedback = text; return 'revise'; }
  else r.baseCheck.notes = [text];
  return 'go';
}
const notTried = (why: string): BaseTry => ({ result: 'unknown', text: `This change was not tried on the current base: ${why}.` });

async function tryOn(r: Run, head: string, tip: string): Promise<BaseTry> {
  const base = `\`${r.base}\`@\`${sha12(tip)}\``;
  const merged = mergeTree(head, tip, r.worktree);
  if (!merged) return notTried(`git could not merge it with ${base}`);
  if (!merged.clean) {
    return { result: 'conflict', text: `This branch conflicts with ${base} in ${firstFew(merged.conflicts.map((f) => `\`${f}\``), 5)}, so it was not tried on it.` };
  }
  const commit = commitMerged(merged.tree, head, tip, 'factory: the change on the current base', r.worktree);
  if (!commit) return notTried(`git could not merge it with ${base}`);
  const output = inRun(r, `gates-base-${roundName(r)}.log`);
  const both = await gatesAt(r, commit, output);
  if ('problem' in both) return notTried(both.problem);
  if (isGreen(both.verdict)) return { result: 'green', text: '' };

  const alone = await baseAlone(r, tip);
  if ('problem' in alone) return notTried(`merged with ${base} it is red (\`${failing(both.verdict)}\`), and ${base} could not be checked by itself: ${alone.problem}`);
  if (!isGreen(alone.verdict)) return { result: 'red-base-red', text: `${base} is red by itself (\`${failing(alone.verdict)}\`), so this change was not tried on it.` };
  return { result: 'red-base-green', text: `The gates are green on this branch, and red once it is merged with ${base}. Change this branch so that they are green in both. Do not merge or rebase; `
    + `\`git show ${tip}:<file>\` and \`git diff HEAD...${tip}\` show what \`${r.base}\` has now. \`${both.verdict}\`. Last output:\n${fence(tail(textOf(output), 60))}` };
}

type Gates = { verdict: string } | { problem: string };
/** The gates of the task in the side worktree, at COMMIT. */
async function gatesAt(r: Run, commit: string, output: string): Promise<Gates> {
  const side = await putSide(r, commit, inRun(r, 'setup-side.log'));
  await stopPoint(r);
  if ('problem' in side) return side;
  const verdict = await gatesIn(r, side.dir, r.task.gateLevel, output);
  log(`  ${verdict || 'no FACTORY_GATES line'}`);
  return verdict ? { verdict } : { problem: 'the gates gave no verdict there' };
}
/** Once for a commit of the base: whether it is green without the change. */
async function baseAlone(r: Run, tip: string): Promise<Gates> {
  const before = r.baseCheck.baseAlone.get(tip);
  if (before) return { verdict: before };
  log(`  not green: ${r.base} by itself`);
  const alone = await gatesAt(r, tip, inRun(r, `gates-base-alone-${roundName(r)}.log`));
  if ('verdict' in alone) r.baseCheck.baseAlone.set(tip, alone.verdict);
  return alone;
}
const isGreen = (verdict: string): boolean => verdict.includes('status=GREEN');
/** The gates that failed; for one that is misconfigured, those that could not run. A verdict that names none: its status. */
export const failing = (verdict: string): string =>
  ['failing', 'misconfigured'].map((k) => new RegExp(`${k}=(\\S+)`).exec(verdict)?.[1] ?? 'none').find((names) => names !== 'none')
    ?? /status=(\S+)/.exec(verdict)?.[1] ?? 'no status';
