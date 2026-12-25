// The text of a message to Telegram: what goes on with an issue, and what the human does about it.
//
// Only words: news.ts scrubs the secrets, cuts the text and sends it.
import { LABEL } from './kit.ts';

export type State = 'running' | 'again' | 'turn' | 'stopped' | 'paused';
export interface About { issue: number; title: string; state: State; what: string; you?: string; next?: string }

const HEAD: Record<State, string> = {
  running: '🟢 Running', again: '🔁 Running again', turn: '🟡 Your turn', stopped: '🔴 Stopped', paused: '⏸ Paused',
};
/** Whether Telegram sends it without a sound. */
export const isSilent = (state: State): boolean => state !== 'turn' && state !== 'stopped';

/** A line break in an issue's title would look like a line of ours. */
export const oneLine = (s: string): string => s.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
/** The text for Telegram. ATTENTION: a message without `about` that the human must act on. */
export function telegramText({ about, title, message, repo, link, attention }: {
  about?: About | undefined; title: string; message: string; repo: string; link?: string | undefined; attention?: boolean | undefined;
}): string {
  // The icon says who it is from, so the prefix goes, also that of "Factory paused: ..."; a title without it stays as it is.
  const top = about
    ? [`${HEAD[about.state]} — ${oneLine(about.what)}`, `#${about.issue} ${oneLine(about.title)}`]
    : [`${attention ? '🔴' : 'ℹ️'} ${title.replace(/^Factory:? (.?)/, (_, first: string) => first.toUpperCase())}`, ...(message ? [message] : [])];
  const rest = [
    ...(about?.you ? [`👤 You: ${oneLine(about.you)}`] : []),
    ...(about?.next ? [`⏭ Next: ${oneLine(about.next)}`] : []),
    ...(repo ? [`📦 ${repo}`] : []),   // none outside a repository: factory telegram setup
    ...(link ? [`🔗 ${link}`] : []),
  ];
  return [...top, ...(rest.length ? ['', ...rest] : [])].join('\n');
}

const WHAT: Partial<Record<string, string>> = {
  budget_exceeded: 'the budget is used up',
  usage_limit: 'Claude usage limit',
  not_approved: 'the issue changed since you approved it',
  auto_mode_stopped: 'an action was refused',
  stopped_by_user: 'you stopped it',
  runner_crashed: 'the run failed',
  container_lost: 'the run failed',
  claude_call_failed: 'the run failed',
  worktree_tampered: 'the worktree was changed',
};
/** An issue that waits for the human after something went wrong. */
export const stoppedAbout = ({ issue, title }: Pick<About, 'issue' | 'title'>, what: string, you: string): About => ({ issue, title, state: 'stopped', what, you });
/** WRITER: the model that wrote last (writerIn in history/too-hard.ts). "default" is what the settings say when they name none. */
export function tooHardWhat(writer: { ran: string; asked: string } | null): string {
  const name = writer?.ran || writer?.asked;
  return `too hard for ${name && name !== 'default' ? name : 'this model'}`;
}
/** The reason of a hand-back in a few words, from its category. */
export function stoppedWhat(category: string, asked: boolean): string {
  if (asked) return 'it has a question for you';   // never the question itself: docs/security.md
  if (/^check:.*too_large$/.test(category)) return 'the change is too large';
  if (/protected/.test(category)) return 'it would change a protected file';
  if (/^check:/.test(category)) return 'the checks are not green';
  return WHAT[category] ?? 'handed back';
}
/** What the human does after a hand-back. */
export function stoppedYou(asked: boolean): string {
  return asked ? `answer on the issue, then put ${LABEL.ready} back` : 'read the last comment on the issue; it says how to go on';
}
