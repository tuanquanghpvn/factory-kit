// An answer that the agent of the conversation gave by itself, because it is already written somewhere
// (factory batch answer --by-agent): how it stands in a comment. Its marker makes it a comment of the
// factory for everything that looks for what people wrote.
import { quote } from './text.ts';

/** Where the answer is written already, and the words there. */
export interface Source { where: string; quote: string }

const MARK = '<!-- factory-agent-answer:v1 -->';
const REGION: readonly [string, string] = ['<!-- factory-source:begin -->', '<!-- factory-source:end -->'];

/** QUESTION: quoted already, or ''. */
export const agentAnswerComment = (question: string, source: Source, text: string): string => `${MARK}
${question}**Answered by the agent in the conversation, not by a person.** The answer is already written here:

${REGION[0]}
**Source:** \`${source.where}\`

${quote(source.quote)}
${REGION[1]}

${text}`;

/** Null for any other comment, and for one that lacks its source, the quote or the answer. */
export function parseAgentAnswer(body: string): { source: Source; text: string } | null {
  const lines = body.split('\n').map((l) => l.replace(/\r$/, ''));
  const [from, to] = [lines.indexOf(REGION[0]), lines.indexOf(REGION[1])];
  if (lines[0] !== MARK || from < 0 || to < from) return null;
  const where = /^\*\*Source:\*\* `([^`]+)`$/.exec(lines[from + 1] ?? '')?.[1]?.trim() ?? '';
  const words = lines.slice(from + 2, to).filter((l) => l.startsWith('>')).map((l) => l.replace(/^> ?/, '')).join('\n').trim();
  const text = lines.slice(to + 1).join('\n').trim();
  return where && words && text ? { source: { where, quote: words }, text } : null;
}
