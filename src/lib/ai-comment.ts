// The line at the top of every comment of the factory: an AI wrote it, and in which role. It is for people and is
// never parsed; the hidden marker before it says what a comment is. Words of the human get none.

export type Voice = 'review' | 'fix' | 'question' | 'note';
const MARKER = /^<!-- factory-.*-->\r?$/;
const PREFIX = /^🤖 \*\*AI (?:review|fix|question|note)\*\*(?: · .*)?\r?$/;

/** "🤖 **AI review** · round 1/3 · important" */
export const aiPrefix = (voice: Voice, ...more: string[]): string => [`🤖 **AI ${voice}**`, ...more].join(' · ');

/** The marker lines that TEXT begins with, and the lines after them. */
function parts(text: string): { markers: string[]; rest: string[] } {
  const lines = text.split('\n');
  const from = lines.findIndex((l) => !MARKER.test(l));
  return from < 0 ? { markers: lines, rest: [] } : { markers: lines.slice(0, from), rest: lines.slice(from) };
}
/** TEXT with the prefix on a line of its own after its leading marker lines, else at the top. Not twice. */
export function byAi(voice: Voice, text: string, ...more: string[]): string {
  const { markers, rest } = parts(text);
  return PREFIX.test(rest[0] ?? '') ? text : [...markers, aiPrefix(voice, ...more), '', ...rest].join('\n');
}
/** TEXT without leading marker lines and the prefix: what a person reads first. */
export function withoutAiPrefix(text: string): string {
  const { rest } = parts(text);
  if (PREFIX.test(rest[0] ?? '')) rest.splice(0, rest[1]?.trim() === '' ? 2 : 1);
  return rest.join('\n');
}
