// The findings of a review: as they may be posted, and as text.
import type { Severity } from '../lib/reviewers.ts';
import { linesOf, scrubSecrets } from '../lib/text.ts';
import type { Counts, Review } from './record.ts';

const SEVERITIES = ['critical', 'important', 'minor'] as const satisfies readonly Severity[];
const FINDERS = { claude: 'Claude', codex: 'Codex' } as const;
type Finder = keyof typeof FINDERS;
/** KNOWN: the pull request already lists it as still open. */
export interface Finding { severity: Severity; path: string; line: number; body: string; found_by: Finder[]; known: boolean }
export interface Findings { summary: string; findings: Finding[] }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** What a session or a reviewer wrote: only the list is sure to be there. */
export interface RawFindings { verdict?: unknown; summary?: unknown; findings: unknown[] }
export const hasFindings = (v: unknown): v is RawFindings => isObject(v) && Array.isArray(v['findings']);

const textOf = (v: unknown): string => (typeof v === 'string' ? v : v === undefined || v === null || v === false ? '' : JSON.stringify(v));
const cut = (text: string, max: number): string => [...text].slice(0, max).join('');

/** As they may be posted: severities and lines as the format says, found_by only "claude" and
 *  "codex", texts scrubbed and kept to a sane length. */
export function normalize(raw: RawFindings): Findings {
  return {
    summary: scrubSecrets(cut(textOf(raw.summary), 4000), { quiet: true }),
    findings: raw.findings.filter(isObject).map((f) => {
      const severity = textOf(f['severity']).toLowerCase();
      const by = [f['found_by']].flat().map((b) => textOf(b).toLowerCase());
      return {
        severity: SEVERITIES.find((s) => s === severity) ?? 'minor',
        path: textOf(f['path']).replace(/^\.\//, '').replace(/^code\//, ''),
        line: Number(textOf(f['line'])) || 0,
        body: scrubSecrets(cut(textOf(f['body']), 2000), { quiet: true }).replace(/\n+$/, ''),
        found_by: (['claude', 'codex'] as const).filter((name) => by.includes(name)),
        known: textOf(f['known']) === 'true',
      };
    }),
  };
}

export const countBySeverity = (findings: readonly Finding[]): Counts =>
  Object.fromEntries(SEVERITIES.map((s) => [s, findings.filter((f) => f.severity === s).length] as const).filter(([, n]) => n > 0));

/** A list, the worst first. */
export function findingsList(findings: readonly Finding[]): string {
  return SEVERITIES.flatMap((s) => findings.filter((f) => f.severity === s)).map((f) => {
    const place = f.path ? `\`${f.path}${f.line > 0 ? `:${f.line}` : ''}\` ` : '';
    const by = f.found_by.length ? ` (found by ${f.found_by.map((b) => FINDERS[b]).join(' and ')})` : '';
    return `- **[${f.severity}]** ${place}${f.body.replaceAll('\n', ' ')}${by}`;
  }).join('\n');
}

/** The lines GitHub accepts an inline comment on, as "path<TAB>line". */
export function diffLines(diff: string): Set<string> {
  const found = new Set<string>();
  let path = '';
  let line = 0;
  for (const l of linesOf(diff)) {
    if (l.startsWith('+++ ')) path = l.slice(4).replace(/^b\//, '').replace(/\t$/, '');
    else if (l.startsWith('@@ ')) line = Number(/ \+(\d+)/.exec(l)?.[1] ?? 0);
    else if (l.startsWith('+') || l.startsWith(' ')) {
      if (path && path !== '/dev/null') found.add(`${path}\t${line}`);
      line++;
    }
  }
  return found;
}

/** The review as it is posted. LEAD: more than the verdict before the summary; COST in US dollars. */
export function reviewText(review: Review, { summary, findings }: Findings, more: { verdict: string; lead?: string; cost?: number }): string {
  const ran = review.readOnly ? 'read only, nothing from this PR was run' : 'gates run on this commit';
  const footer = [
    review.specIssue ? `Checked against the ${review.specFrom ? '' : 'approved '}spec of #${review.specIssue}${review.specFrom && `, ${review.specFrom}`}.` : 'No approved spec: checked against the PR description.',
    review.readOnly ? `Read only because ${review.readOnly}.` : `\`${review.gatesLine}\`.`,
    `Comments only: the factory never approves, requests changes or merges. Review \`${review.id}\`${more.cost === undefined ? '' : `, $${more.cost}`}.`,
  ];
  return scrubSecrets([
    '## Factory code review',
    [...(more.verdict ? [`**${more.verdict}**`] : []), ran, `commit \`${review.headSha.slice(0, 12)}\``].join(' · '),
    more.lead ?? '',
    summary,
    findings.length ? `### Findings (${findings.length})\n\n${findingsList(findings)}` : '',
    `---\n<sub>${footer.join(' ')}</sub>`,
  ].filter(Boolean).join('\n\n')) + '\n';
}
