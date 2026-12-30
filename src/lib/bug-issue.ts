// The body of a bug issue, from a report: of a human (factory-bug) or of a routine.
import { fillTemplate, mdSection, readIssueTemplate, testChangesBlock, testsForPeople } from './issues.ts';
import { BLOCK } from './kit.ts';
import { handoffBlock, type Terms } from './new-issue.ts';
import { chomp, linesOf } from './text.ts';

const isComment = (line: string): boolean => /^\s*<!--.*-->\s*$/.test(line);

/** The headings of the report's template whose guidance comment starts with "required:". */
function requiredSections(template: string): string[] {
  const lines = linesOf(template).filter((l) => l.trim());
  return lines.flatMap((l, i) => {
    const heading = /^##+ +(.*)$/.exec(l)?.[1];
    return heading !== undefined && /^\s*<!--\s*required:/.test(lines[i + 1] ?? '') ? [heading] : [];
  });
}
/** A section of that name, at any level, holds more than guidance comments. */
function isFilledIn(section: string, report: string): boolean {
  let inside = false;
  return linesOf(report).some((l) => {
    const heading = /^#+ +(.*?)\s*$/.exec(l)?.[1];
    if (heading !== undefined) { inside = heading.toLowerCase() === section.toLowerCase(); return false; }
    return inside && l.trim() !== '' && !isComment(l);
  });
}
/** The first required section that a report does not fill in; undefined when all are there. */
export function missingSection(report: string): { missing: string | undefined } | { problem: string } {
  const template = readIssueTemplate('bug-report.md', []);
  return 'problem' in template ? template : { missing: requiredSections(template.text).find((s) => !isFilledIn(s, report)) };
}

export interface BugIssue {
  title: string; report: string; doneWhen: string; gate: string; terms: Terms;
  origin: string;      // the number of the issue it was reported in, or ''
  overview: string;    // the section for people, or ''
  confirmed: string;   // who stands for the expected behavior, for the label above it
  checkedBy?: string;  // who let it start when no person did, for the handoff block
}
/** Without its hash, which finishedBody fills in. */
export function bugIssueBody({ title, report: written, doneWhen, gate, terms, origin, overview, confirmed, checkedBy }: BugIssue): { body: string } | { problem: string } {
  const template = readIssueTemplate('issue-bug.md', ['HANDOFF', 'BUG_REPORT']);
  if ('problem' in template) return template;
  // The template's guidance comments are dropped from the report on the way in.
  const report = chomp(linesOf(written).filter((l) => !isComment(l)).join('\n'));
  // Expected, Actual, Evidence and Scope are cut from the same text as the marked block, never summarised.
  const cut = ([
    ['Expected behavior', `**Expected (${confirmed}; the factory reads the copy in the bug report below)**`],
    ['Actual behavior', '**Actual**'],
    ['Evidence', '**Evidence**'],
    ['Scope', '**Must not change**'],
  ] as const).flatMap(([section, label]) => { const text = mdSection(section, report); return text ? [`${label}\n${text}`] : []; });

  const body = fillTemplate(template.text, {
    HANDOFF: handoffBlock({ kind: 'bug', origin_issue: origin, done_when: doneWhen, gate_level: gate, base_branch: terms.base, ...(checkedBy ? { checked_by: checkedBy } : {}) }),
    BUG_REPORT: [BLOCK.bug[0], report, BLOCK.bug[1]].join('\n'),
    TITLE: title, DONE_WHEN: doneWhen, GATE: gate, BASE_BRANCH: terms.base, ORIGIN: origin ? `#${origin}` : '—',
    TESTS: testChangesBlock(terms.tests),
    OVERVIEW: overview,
    AT_A_GLANCE: [
      `**Done when:** ${doneWhen}`, ...cut,
      `${origin && `**Reported in:** #${origin} · `}**Gate:** ${gate} · **Base:** ${terms.base}`,
      testsForPeople(terms.tests),
    ].join('\n\n'),
  });
  return { body };
}
