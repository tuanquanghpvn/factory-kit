// What a session came to, for people: the report, and the lines that a comment shares with it.
import { fence, inertLine, oneLine } from '../lib/text.ts';
import { writeAtomic } from '../lib/files.ts';
import { conclude, conclusionLine, renewed, type Outcome, type Release, type Seen, type Standing } from './result.ts';
import { flowsOf, inSession, results, type Session, type Tested } from './session.ts';

const SIGN: Record<Seen['result'], string> = { pass: '✅', fail: '❌', could_not_check: '✋', not_on_dev: '❔' };
/** A criterion with what was seen. MAX: how long each text may be. */
export function seenLines(s: Seen, max = 400): string {
  const head = `- ${SIGN[s.result]} ${inertLine(s.text, max)}`;
  if (s.result === 'pass') return `${head}<br>${inertLine(s.saw, max)}`;
  if (s.result !== 'fail') return `${head}<br>${s.result === 'not_on_dev' ? 'Not on DEV: ' : ''}${inertLine(s.reason, max)}`;
  // In a code block addresses stay as they are, and nothing is a link or a mention.
  const told = [...s.steps.map((step, i) => `${i + 1}. ${oneLine(step)}`), '', `Expected: ${s.expected}`, `Actual:   ${s.actual}`, ...(s.often ? [`How often: ${s.often}`] : [])].join('\n');
  return `${head}\n\n${fence(told, 'text', max * 8).split('\n').map((l) => l && `  ${l}`).join('\n')}\n`;
}
export const detailLines = (t: Pick<Tested, 'seen' | 'left_out' | 'costly'>, max?: number): string => [
  ...t.seen.map((s) => seenLines(s, max)),
  ...t.left_out.map((l) => `- ➖ ${inertLine(l.text, max ?? 400)}<br>Not tested on DEV: ${inertLine(l.why, max ?? 400)}`),
  ...overspent(t).map((o) => `- ⚠️ ${inertLine(o, 400)}`),
].join('\n');
const overspent = ({ costly }: Pick<Tested, 'costly'>): string[] => {
  const times = costly.done.reduce((n, d) => n + d.times, 0);
  const max = costly.planned.reduce((n, c) => n + c.max, 0);
  return times > max ? [`What costs money was done ${times} times; the plan allowed ${max}: ${costly.done.map((d) => `${d.what} (${d.times})`).join(', ')}`] : [];
};

/** Every pull request that counts for the release: those of the session, and the ones still open from earlier. */
export function standings(s: Session): Standing[] {
  const tested = results(s);
  const again = renewed(tested);
  const later = (n: number): number[] => s.later[String(n)] ?? [];
  return [
    ...s.inputs.map((i) => ({ number: i.number, title: i.title, outcome: tested.find((t) => t.number === i.number)?.outcome ?? 'not_tested' as const, later: later(i.number) })),
    ...s.open.map((o) => ({ number: o.number, title: o.title, outcome: again.find((a) => a.number === o.number)?.outcome ?? o.outcome, later: later(o.number) })),
  ];
}
export const releaseOf = (s: Session): Release => conclude(standings(s), flowsOf(s)?.seen ?? null);

const TITLES: readonly [Outcome, string][] = [['failed', 'Failed'], ['manual', 'A person has to test'], ['not_tested', 'Not tested'], ['passed', 'Passed'], ['skipped', 'Skipped']];
/** report.md, and the same text. */
export function writeReport(s: Session): string {
  const tested = results(s);
  const all = standings(s);
  const release = releaseOf(s);
  const flows = flowsOf(s);
  const numbers = (n: readonly number[]): string => n.map((x) => `#${x}`).join(', ');
  const part = ([outcome, title]: readonly [Outcome, string]): string[] => {
    const of = all.filter((x) => x.outcome === outcome);
    return of.length ? ['', `## ${title}`, ...of.flatMap((x) => {
      const t = tested.find((r) => r.number === x.number);
      return ['', `### #${x.number} ${inertLine(x.title, 200)}`, '', ...(t?.note ? [inertLine(t.note, 400)] : []), ...(t ? [detailLines(t)].filter(Boolean) : ['From an earlier QA: see its comment.']),
        ...(outcome === 'failed' && x.later.length ? [`\nChanged the same files later: ${numbers(x.later)}`] : []),
        ...(outcome === 'failed' ? [`\nA fix that the factory makes from its bug issue is recognised. After any other fix, run \`/factory:qa ${x.number}\`.`] : [])];
    })] : [];
  };
  const text = [
    `# QA on DEV: ${conclusionLine(release)}`, '', `Session ${s.id}, merged into \`${s.base}\` since ${s.since}`, '',
    ...release.why.map((w) => `- ${w}`),
    ...(s.others ? [`- ${s.others} merged pull request(s) of other people have no QA result; they do not count here`] : []),
    ...(s.reverted.length ? [`- reverted, so not tested: ${numbers(s.reverted)}`] : []),
    ...TITLES.flatMap(part), '', '## Main flows', '',
    ...(flows?.seen ? flows.seen.map((f) => seenLines(f) + (f.suspects.length ? `  May come from: ${numbers(f.suspects)} (a suspicion)` : '')) : [flows?.note || 'Not tested.']),
    '', `Claude: ${s.claude.cost_usd.toFixed(2)} USD`, '',
  ].join('\n');
  writeAtomic(inSession(s, 'report.md'), text);
  return text;
}
