// What the library says about the world of a suite: tests/unit/ask QUESTION [ARG...]
//   runnable                       the ready issues that can run now
//   open-questions                 the issues with saved work that wait for the human
//   setting NAME                   one setting, as the config files give it
//   content-hash KIND FILE         the approved content of an issue body
//   worktree-print DIR             the hash of what is uncommitted in a worktree
//   answers FILE RUN AT AUTHOR     what was said on an issue (its JSON) since RUN handed it back
//   answered-tests FILE RUN AT AUTHOR   the existing tests that those answers allow to change
import fs from 'node:fs';
import { setSignedIn } from '../../src/lib/accounts.ts';
import { config, loadConfig, type Config } from '../../src/lib/config.ts';
import type { Issue } from '../../src/lib/github.ts';
import { contentHash } from '../../src/lib/issues.ts';
import { isKind } from '../../src/lib/kinds.ts';
import { answersTestChanges, issueAnswers, openQuestions, worktreePrint } from '../../src/lib/parked.ts';
import { runnableReadyIssues } from '../../src/lib/queue.ts';

const [question, first = '', run = '', at = '', author = ''] = process.argv.slice(2);
loadConfig();
const said = () => {
  config.ALLOWED_AUTHORS = author;
  setSignedIn(author);
  return issueAnswers(JSON.parse(fs.readFileSync(first, 'utf8')) as Issue, run, at);
};
switch (question) {
  case 'runnable': runnableReadyIssues().forEach((n) => console.log(n)); break;
  case 'open-questions': openQuestions().forEach((n) => console.log(n)); break;
  case 'setting': console.log(String(config[first as keyof Config])); break;
  case 'content-hash': console.log(contentHash(isKind(first) ? first : 'feature', fs.readFileSync(run, 'utf8'))); break;
  case 'worktree-print': {
    const print = worktreePrint(first);
    if (print === null) process.exitCode = 1; else console.log(print);
    break;
  }
  case 'answers': console.log(JSON.stringify(said())); break;
  case 'answered-tests': console.log(JSON.stringify(answersTestChanges(said(), at))); break;
  default: console.error(`ask: no question '${question ?? ''}'`); process.exitCode = 2;
}
