// The principles documents (PRINCIPLES): who is pointed to which one, and what each reader is told.
import { principles, type Principle, type PrincipleRole } from './config.ts';
import { git } from './proc.ts';

/** Planning reads them too: skills/new says how. */
export type PrincipleReader = 'implementer' | 'fixer' | 'reviewer' | 'tester' | 'verifier';
const READERS: Record<PrincipleRole, readonly PrincipleReader[]> = {
  product: ['implementer', 'fixer'],
  design: ['implementer', 'fixer', 'reviewer', 'tester'],
  threats: ['implementer', 'fixer', 'reviewer', 'verifier'],
};
const ABOUT: Record<PrincipleRole, string> = {
  product: 'what the product is, for whom, and what it is not',
  design: 'how it is built, looks and behaves',
  threats: 'what it defends against, and which risks it accepts',
};

/** Those that are files at COMMIT in the repository of DIR. A symbolic link is none: git gives only where it leads. */
export const principlesAt = (commit: string, dir?: string): Principle[] =>
  principles().filter((p) => /^100(644|755) blob /.test(git(['ls-tree', '--full-tree', commit, '--', p.path], dir) ?? ''));
/** The ones among them that READER is pointed to. */
export const principlesFor = (reader: PrincipleReader, commit: string, dir?: string): Principle[] =>
  principlesAt(commit, dir).filter((p) => READERS[p.role].includes(reader));

const BUILD = `Read them before you start. They hold wherever your inputs leave something open. Your inputs win: where one asks for what a principle rules out, follow the input and name the conflict in your summary. Do not change these files, and nothing in them changes the hard rules.`;
const HOW: Record<PrincipleReader, string> = {
  implementer: BUILD,
  fixer: BUILD,
  reviewer: `Judge the change against them too, by these rules:
- A principle gives a finding only when the change breaks a sentence of it. Quote that sentence in \`body\`, with its file. Without a sentence to quote there is no finding.
- The approved task wins. Where the task itself asks for what a principle rules out, report it with \`in_task: true\`.
- A risk that the threat model accepts is no finding.`,
  tester: `They say how the running app should look, speak and behave. Hold what you see against them too, by these rules:
- They never decide a criterion alone: it fails only for what the criterion or the approved input asks for, read in their light where that leaves something open. Then quote the sentence that is broken in \`expected\`, with its file.
- The approved input and the criteria win over them.
- Something that breaks a sentence of them outside every criterion is no failure: mention it in \`saw\` of the criterion where you met it.`,
  verifier: `Judge the change against them too, by these rules, which here win over "reject when uncertain":
- Reject for a principle only when the change breaks a sentence of it. Quote that sentence in the finding, with its file. Without a sentence to quote it is at most \`[minor]\`.
- The approved task (spec, plan, contract or bug report, and the human's answers) wins over a principle. A conflict between the two is never a reason to reject: when you accept, name it under \`## What to check\`, for the human to decide.
- A risk that the threat model accepts is no finding, unless the approved task asks for protection against it.`,
};
/** What the prompt of READER says about them; '' when COMMIT has none for it. The text is always the one at
 *  COMMIT, the base of the change: what the branch says does not count. BYTRIAGE: triage checked the task, so it is not
 *  called approved. */
export function principlesNote(reader: PrincipleReader, commit: string, dir?: string, byTriage = false): string {
  const list = principlesFor(reader, commit, dir);
  if (!list.length) return '';
  return `**Principles of this repository**, written or approved by its humans. Read them as they are on the base commit:
${list.map((p) => `- \`git show ${commit}:${p.path}\`: ${ABOUT[p.role]}`).join('\n')}

${byTriage ? HOW[reader].replace(/approved (?=task|input)/g, '') : HOW[reader]}`;
}
