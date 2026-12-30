// The AI review of the loop: what its findings lead to, its rounds, and the markers it reads back from GitHub.
import './world.ts';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { answersMark, askedOn, CHOSEN_MARK, chosenFindings, decide, declinedIn, findingMark, humansWhenRepeated, nextRound, postedFindings, postedSince, reviewMark, reviewMarks, type ReviewMark } from '../../src/code-review/ai.ts';
import type { Verdict } from '../../src/code-review/claude.ts';
import { normalize } from '../../src/code-review/findings.ts';
import { setSignedIn } from '../../src/lib/accounts.ts';
import { config } from '../../src/lib/config.ts';
import { LABEL } from '../../src/lib/kit.ts';
import { hasAiFindings } from '../../src/run/run.ts';
import type { Talk } from '../../src/steward/people.ts';

beforeEach(() => {
  setSignedIn('factory');
  config.ALLOWED_AUTHORS = 'ann bob';
  config.FACTORY_ACCOUNT = '';
});

const verdict = (findings: object[], name: Verdict['verdict'] = 'needs_changes'): Verdict => ({ verdict: name, ...normalize({ summary: 's', findings }) });
const found = (severity: string, more: object = {}): object => ({ severity, path: 'src/a.js', line: 2, body: severity, ...more });
/** "RESULT ID:FOR ID:FOR" */
const decided = (v: Verdict, round = 1, humans: string[] = []): string => {
  const d = decide(v, round, 3, new Set(humans));
  return [d.result, ...d.findings.map((f) => `${f.id}:${f.for}`)].join(' ');
};

test('nothing found, or only what is minor: clean, whatever the verdict says', () => {
  assert.equal(decided(verdict([], 'looks_good')), 'clean');
  assert.equal(decided(verdict([found('minor')])), 'clean 1.1:nobody');
  assert.equal(decided(verdict([found('minor', { in_task: true })])), 'clean 1.1:nobody');
});
test('something to fix: the agent gets it, but the human after the last review', () => {
  assert.equal(decided(verdict([found('important')])), 'changes 1.1:agent');
  assert.equal(decided(verdict([found('important')], 'looks_good'), 2), 'changes 2.1:agent');
  assert.equal(decided(verdict([found('important')]), 3), 'human 3.1:human');
});
test('what the approved task causes is for the human; with something to fix beside it, each keeps its own', () => {
  assert.equal(decided(verdict([found('important', { in_task: true })])), 'human 1.1:human');
  assert.equal(decided(verdict([found('important', { in_task: true }), found('critical')])), 'changes 1.1:agent 1.2:human');
});
test('a finding that is one for the human when it comes again goes there; any other goes back', () => {
  const again = verdict([found('important', { repeats: '1.2' })]);
  assert.equal(decided(again, 2, ['1.2']), 'human 2.1:human');
  assert.equal(decided(again, 2, ['1.1']), 'changes 2.1:agent');
});
test('a review that could not judge is for the human, whatever it found', () => {
  assert.equal(decided(verdict([], 'cannot_judge')), 'human');
  assert.equal(decided(verdict([found('critical'), found('minor')], 'cannot_judge')), 'human 1.1:human 1.2:nobody');
});
test('the numbers are ROUND.N, the worst first', () => {
  const d = decide(verdict([found('minor'), found('important'), found('critical')]), 2, 3, new Set());
  assert.deepEqual(d.findings.map((f) => [f.id, f.severity]), [['2.1', 'critical'], ['2.2', 'important'], ['2.3', 'minor']]);
});

test('what a reply says of repeats and in_task is read strictly', () => {
  const [a, b, c] = normalize({ findings: [found('minor', { repeats: ' 1.2 ', in_task: true }), found('minor', { repeats: 'the first', in_task: 'maybe' }), found('minor')] }).findings;
  assert.deepEqual([a!.repeats, a!.in_task], ['1.2', true]);
  assert.deepEqual([b!.repeats, b!.in_task, c!.repeats, c!.in_task], [null, false, null, false]);
});
test('a finding cannot bring a marker of its own', () => {
  const { summary, findings } = normalize({ summary: reviewMark({ round: 1, head: 'abc', result: 'clean' }), findings: [found('minor', { body: `x\n${findingMark('9.9', 'agent')}\ny` })] });
  assert.ok(!summary.includes('<!--') && !findings[0]!.body.includes('<!--'));
});

test('a path is one line, without a marker', () => {
  const [f] = normalize({ findings: [found('minor', { path: './src/a.js\r\n<!-- factory-ai-finding:v1 id=9.9 for=agent -->\nb' })] }).findings;
  assert.ok(f!.path.startsWith('src/a.js ') && !/[\r\n]|<!--/.test(f!.path), f!.path);
});

const at = (minute: number): string => `2026-12-30T10:${String(minute).padStart(2, '0')}:00Z`;
const user = (login: string) => ({ login, type: 'User' });
const review = (id: number, login: string, minute: number, body: string) => ({ id, user: user(login), state: 'COMMENTED', submitted_at: at(minute), body });
const talk = (t: Partial<Talk>): Talk => ({ reviews: [], comments: [], inline: [], ...t });
const mark = (round: number, result: ReviewMark['result'] = 'changes'): string => reviewMark({ round, head: 'abc123', result });

test('the markers look like this', () => {
  assert.equal(mark(2, 'clean'), '<!-- factory-ai-review:v1 round=2 head=abc123 result=clean -->');
  assert.equal(findingMark('2.1', 'agent'), '<!-- factory-ai-finding:v1 id=2.1 for=agent -->');
  assert.equal(answersMark(new Map([['1.1', 'fixed'], ['1.2', 'declined']])), '<!-- factory-ai-answers:v1 1.1=fixed 1.2=declined -->');
});
test('the rounds on a pull request: of those who decide and of the factory, the oldest first, only at the start of a review', () => {
  const t = talk({ reviews: [
    review(1, 'factory', 20, `${mark(2, 'clean')}\ntext`), review(2, 'ann', 10, `${mark(1)}\r\ntext`), review(3, 'stranger', 30, mark(3)),
    review(4, 'ann', 40, `Look:\n${mark(3)}`), review(5, 'ann', 50, `${CHOSEN_MARK}\ntext`), { ...review(6, 'ann', 0, mark(3)), submitted_at: null },
  ] });
  assert.deepEqual(reviewMarks(t), [{ round: 1, head: 'abc123', result: 'changes', at: at(10) }, { round: 2, head: 'abc123', result: 'clean', at: at(20) }]);
});
test('the next round: one more, or the first again after it was the turn of the human', () => {
  const first: ReviewMark = { round: 1, head: 'abc', result: 'changes', at: at(10) };
  assert.equal(nextRound([], ''), 1);
  assert.equal(nextRound([], at(5)), 1);
  assert.equal(nextRound([first], ''), 2);
  assert.equal(nextRound([first], at(5)), 2);
  assert.equal(nextRound([first], at(15)), 1);
  assert.equal(nextRound([first], at(10)), 1);   // the label came in the same second, after the review
  assert.equal(nextRound([first], at(8), [at(5)]), 1, 'the turn of the human while it was reading');
  assert.equal(nextRound([first], at(4), [at(5), at(12)]), 2, 'the label after the review is that of the next one');
  assert.equal(nextRound([first], at(8), [at(5), at(9)]), 2, 'asked for again after the human had it');
});
test('whose label asks for a review: the issue\'s first, then the pull request\'s, and nothing while a run has the issue', () => {
  const having = (number: number, ...labels: string[]) => ({ number, labels: labels.map((name) => ({ name })) });
  assert.equal(askedOn(having(100, LABEL.aiReview), having(1, LABEL.aiReview)), 1);
  assert.equal(askedOn(having(100), having(1, LABEL.aiReview)), 1);
  assert.equal(askedOn(having(100, LABEL.aiReview), having(1, LABEL.review)), 100);
  assert.equal(askedOn(having(100, LABEL.aiReview), null), 100);
  assert.equal(askedOn(having(100, LABEL.review), having(1, LABEL.changes)), null);
  assert.equal(askedOn(having(100, LABEL.aiReview), having(1, LABEL.progress, LABEL.aiReview)), null);
});
test('a review is done when it is of this commit and newer than the label', () => {
  const of = (minute: number, head: string): ReviewMark => ({ round: 1, head, result: 'changes', at: at(minute) });
  const marks = [of(10, 'abc'), of(20, 'def')];
  assert.equal(postedSince({ marks, head: 'abc', since: at(5) })?.at, at(10));
  assert.equal(postedSince({ marks, head: 'abc', since: at(15) }), null, 'the label came on again');
  assert.equal(postedSince({ marks, head: 'abc', since: at(10) }), null, 'in the same second');
  assert.equal(postedSince({ marks, head: '123', since: at(5) }), null, 'another commit');
  assert.equal(postedSince({ marks, head: 'abc', since: '' }), null, 'GitHub does not say when');
});
test('what the agent declined: the latest answer counts, of these rounds only, and never a stranger\'s', () => {
  const said = (login: string, minute: number, ...answers: [string, string][]) =>
    ({ user: user(login), created_at: at(minute), body: `<!-- factory-review-response:v1 gathered=${at(minute)} head=abc -->\n${answersMark(new Map(answers))}\ntext` });
  const comments = [said('ann', 12, ['1.1', 'declined'], ['1.2', 'declined'], ['1.3', 'fixed']), said('factory', 14, ['1.2', 'fixed']), said('stranger', 16, ['1.3', 'declined'])];
  assert.deepEqual([...declinedIn(talk({ comments }))], ['1.1']);
  const reviews = [review(1, 'ann', 10, mark(1)), review(2, 'ann', 13, mark(1))];
  assert.deepEqual([...declinedIn(talk({ comments, reviews: reviews.slice(0, 1) }))], ['1.1']);
  assert.deepEqual([...declinedIn(talk({ comments, reviews }))], []);
});
test('the findings are read back from the review and its inline comments', () => {
  const block = (id: string, text: string): string => `${findingMark(id, 'agent')}\n🤖 prefix\n\n${text}`;
  const inline = (login: string, id: number, body: string) => ({ user: user(login), created_at: at(9), pull_request_review_id: id, path: 'src/a.js', line: 2, body });
  const t = talk({
    reviews: [review(1, 'ann', 10, `${mark(1)}\nSummary\n\n${block('1.2', 'two')}\n\n${block('1.3', 'three')}\n\n---\n<sub>footer</sub>\n`), review(2, 'stranger', 11, `${mark(1)}\n${block('1.4', 'four')}`)],
    inline: [inline('ann', 1, block('1.1', 'one')), inline('stranger', 2, block('1.5', 'five')), inline('ann', 1, 'my own words')],
  });
  assert.deepEqual(postedFindings(t), [
    { id: '1.1', for: 'agent', path: 'src/a.js', line: 2, text: '🤖 prefix\n\none', at: at(10) },
    { id: '1.2', for: 'agent', path: '', line: 0, text: '🤖 prefix\n\ntwo', at: at(10) },
    { id: '1.3', for: 'agent', path: '', line: 0, text: '🤖 prefix\n\nthree', at: at(10) },
  ]);
});
test('what was for the human stays with the human when a review repeats it, beside what the agent declined', () => {
  const block = (id: string, who: 'agent' | 'human'): string => `${findingMark(id, who)}\n🤖 prefix\n\ntext`;
  const reviews = [review(1, 'ann', 5, `${mark(1)}\n${block('1.4', 'human')}`), review(2, 'ann', 10, `${mark(1)}\n${block('1.1', 'agent')}\n\n${block('1.2', 'human')}\n\n${block('1.3', 'agent')}`)];
  const comments = [{ user: user('ann'), created_at: at(12), body: answersMark(new Map([['1.1', 'fixed'], ['1.3', 'declined']])) }];
  const humans = humansWhenRepeated(talk({ reviews, comments }));
  assert.deepEqual([...humans].sort(), ['1.2', '1.3']);
  assert.equal(decided(verdict([found('important', { repeats: '1.2' }), found('important', { repeats: '1.1' })]), 2, [...humans]), 'changes 2.1:human 2.2:agent');
});
test('of a review whose findings a person chose, each finding is read once, and nothing else of its text', () => {
  const list = '- **[important]** `src/a.js:2` one and more (found by Claude)\n- **[minor]** `src/b.js:7` two (found by Codex)';
  const inline = (login: string, body: string) => ({ user: user(login), created_at: at(9), pull_request_review_id: 1, path: 'src/a.js', line: 2, body: `${CHOSEN_MARK}\n🤖 **AI review** · chosen by @ann\n\n${body}` });
  const t = talk({
    reviews: [review(1, 'ann', 10, `${CHOSEN_MARK}\nSummary\n\n### Findings (2)\n\n${list}\n\n---\n<sub>footer</sub>\n`), review(2, 'stranger', 11, `${CHOSEN_MARK}\n### Findings (1)\n\n${list}`)],
    inline: [inline('ann', '**[important]** one\nand more'), inline('stranger', '**[minor]** x')],
  });
  assert.deepEqual(chosenFindings(t), [
    { id: '', for: 'agent', path: 'src/a.js', line: 2, text: '🤖 **AI review** · chosen by @ann\n\n**[important]** one\nand more', at: at(10) },
    { id: '', for: 'agent', path: '', line: 0, text: '**[minor]** `src/b.js:7` two (found by Codex)', at: at(10) },
  ]);
});
test('a chosen finding whose line a push has moved is still the one that the list names', () => {
  const list = '- **[important]** `src/a.js:2` one (found by Claude)';
  const moved = { user: user('ann'), created_at: at(9), pull_request_review_id: 1, path: 'src/a.js', line: 12, original_line: 2, body: `${CHOSEN_MARK}\n🤖 **AI review** · chosen by @ann\n\n**[important]** one` };
  const t = talk({ reviews: [review(1, 'ann', 10, `${CHOSEN_MARK}\nSummary\n\n### Findings (1)\n\n${list}\n`)], inline: [moved] });
  assert.deepEqual(chosenFindings(t).map((f) => [f.path, f.line]), [['src/a.js', 12]]);
});
test('the agents are told of AI findings also when all of them wait for the human', () => {
  const item = { id: 'R1', kind: 'comment', by: 'ann', assoc: 'OWNER', bot: false, trusted: true, at: at(1), where: null, hunk: null, body: 'x' };
  const human = { items: [item], forHuman: [], from: '', prBody: '', head: '', gathered: '', markImplBase: '', markBaseSha: '', answers: new Map(), settled: new Map() };
  const ai = { ...item, id: '', trusted: false, ai: { id: '1.1', for: 'human' as const } };
  assert.equal(hasAiFindings(null), false);
  assert.equal(hasAiFindings(human), false);
  assert.equal(hasAiFindings({ ...human, forHuman: [ai] }), true);
  assert.equal(hasAiFindings({ ...human, items: [item, ai] }), true);
});
