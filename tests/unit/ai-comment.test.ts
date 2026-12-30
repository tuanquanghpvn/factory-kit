// The line that says an AI wrote a comment: where it stands, that it is on every comment of the factory, and that
// what reads comments does so with it and without it.
import './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { readMark, tooHardMark } from '../../src/history/too-hard.ts';
import { setSignedIn } from '../../src/lib/accounts.ts';
import { agentAnswerComment, parseAgentAnswer } from '../../src/lib/agent-answers.ts';
import { aiPrefix, byAi, withoutAiPrefix } from '../../src/lib/ai-comment.ts';
import { config } from '../../src/lib/config.ts';
import { inKit, PARK_MARK } from '../../src/lib/kit.ts';
import { isHandback, issueAnswers, questionRegion } from '../../src/lib/parked.ts';
import { HANDBACK_MARK, roundSaidFor, roundsSaid, stewardMark, stewardStop } from '../../src/steward/memory.ts';
import { openSince, responseMark, withdrawnMark, type Talk } from '../../src/steward/people.ts';

beforeEach(() => { config.ALLOWED_AUTHORS = 'me'; setSignedIn('me'); });

const MARK = '<!-- factory-x:v1 -->';
test('the prefix names the voice, then what else there is to say', () => {
  assert.equal(aiPrefix('review', 'round 1/3', 'important'), '🤖 **AI review** · round 1/3 · important');
  assert.equal(aiPrefix('fix'), '🤖 **AI fix**');
});
test('it comes after the leading markers, else first', () => {
  assert.equal(byAi('note', `${MARK}\nHi`), `${MARK}\n🤖 **AI note**\n\nHi`);
  assert.equal(byAi('note', `${MARK}\n${MARK}\nHi\n${MARK}\n`), `${MARK}\n${MARK}\n🤖 **AI note**\n\nHi\n${MARK}\n`);
  assert.equal(byAi('review', 'Hi', 'chosen by @me'), '🤖 **AI review** · chosen by @me\n\nHi');
});
test('never twice, whatever the voice', () => {
  for (const text of ['Hi', `${MARK}\nHi`]) {
    const once = byAi('question', text, 'more');
    assert.equal(byAi('question', once, 'more'), once);
    assert.equal(byAi('note', once), once);
  }
  assert.equal(byAi('note', '🤖 **AI notebook**'), '🤖 **AI note**\n\n🤖 **AI notebook**', 'words that only look like it');
});
test('without it: what a person reads first', () => {
  for (const text of ['Hi\n\nyou', `${MARK}\nHi\n\nyou`]) {
    assert.equal(withoutAiPrefix(byAi('fix', text)), 'Hi\n\nyou');
    assert.equal(withoutAiPrefix(text), 'Hi\n\nyou', 'an old comment');
  }
  assert.equal(withoutAiPrefix(byAi('fix', 'Hi').replaceAll('\n', '\r\n')), 'Hi', 'edited on GitHub');
});

// ---- who reads comments ----------------------------------------------------------------------
/** A comment of now, and one of an older version. */
const both = (text: string): string[] => [byAi('note', text), text];
const at = (n: number): string => `2026-01-01T00:00:0${n}Z`;
test('the marks of the steward and of a round', () => {
  for (const text of both(`${stewardMark('round=2 head=abc from=def')}\nDone.`)) assert.deepEqual([roundsSaid([text]), roundSaidFor([text], 'def')], [2, true]);
  for (const text of both(`${PARK_MARK}\n${HANDBACK_MARK}\n**It stopped.** Why.\n\n**To go on**, one of these:`)) assert.equal(stewardStop(text), '**It stopped.** Why.');
  const talk = (body: string): Talk => ({ reviews: [], inline: [], comments: [{ user: { login: 'me' }, created_at: at(5), body }] });
  for (const mark of [responseMark(at(4), 'abc'), withdrawnMark(at(4))]) for (const text of both(`${mark}\nDone.`)) assert.equal(openSince(talk(text), [], at(1)), at(4));
});
test('hand-backs, their question, and what was too hard', () => {
  for (const body of both(`${PARK_MARK}\n**Factory handed this issue back to you.**\n\n${questionRegion('Up?')}\n- Logs: R1\n${tooHardMark('rounds_exhausted', null)}\n`)) {
    const c = { id: '1', author: { login: 'me' }, createdAt: at(1), body };
    assert.ok(isHandback(c));
    assert.deepEqual(issueAnswers({ comments: [c] }, 'R1', at(1)).map((s) => [s.kind, s.body]), [['question', 'Up?']]);
    assert.equal(readMark(body)?.reason, 'rounds_exhausted');
  }
});
test('the answer of an agent', () => {
  for (const body of both(agentAnswerComment('> Up?\n\n', { where: 'spec', quote: 'Half up.' }, 'Up.'))) {
    assert.deepEqual(parseAgentAnswer(body), { source: { where: 'spec', quote: 'Half up.' }, text: 'Up.' });
  }
});

// ---- every comment has it --------------------------------------------------------------------
const POSTS = /\bcommentOn\(|'(?:pr|issue)', '(?:comment|review)'|'--comment'|addComment|\/(?:reviews|comments)`[^\n]*'POST'/;
/** Functions that post a text as it comes. made: where the factory's own text for them is made. */
const AS_IT_COMES: Record<string, { why: string; made?: RegExp }> = {
  'src/lib/github.ts commentOn': { why: 'its callers are looked at' },
  'src/batch/answer.ts post': { why: 'the words of the human; an answer of the agent has the prefix already', made: /byAi\('note', agentAnswerComment\(/ },
  'src/batch/approve.ts approve': { why: 'the guidance of the human' },
  'src/commands/batch.ts commentOnPr': { why: 'the review of the human' },
  'src/watch/owed.ts said': { why: 'the comment that a run wrote, compared whole with those on the issue; the one made there has the prefix', made: /byAi\('question', `\$\{PARK_MARK\}/ },
};
test('every function that posts a comment gives it the prefix', () => {
  const found: string[] = [];
  for (const name of fs.readdirSync(inKit('src'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'))) {
    const file = path.join('src', name);
    const text = fs.readFileSync(inKit(file), 'utf8');
    // A function of the file starts where a line does.
    for (const part of text.split(/^(?=(?:export )?(?:async )?(?:function|const|let|class) )/m)) {
      if (!POSTS.test(part)) continue;
      const here = `${file} ${/(?:function|const|let|class) (\w+)/.exec(part)?.[1] ?? '?'}`;
      found.push(here);
      const known = AS_IT_COMES[here];
      if (known) assert.ok(!known.made || known.made.test(text), `${here}: ${known.why}`);
      else assert.ok(part.includes('byAi('), `${here} posts a comment without byAi (src/lib/ai-comment.ts)`);
    }
  }
  assert.deepEqual(Object.keys(AS_IT_COMES).filter((k) => !found.includes(k)), [], 'these post nothing any more');
  assert.ok(found.length >= 17, found.join('\n'));
});
