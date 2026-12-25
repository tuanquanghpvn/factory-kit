// News never stops the work that it is about.
import './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newsStarted, telegramSendNow } from '../../src/lib/news.ts';

// Older data or a wrong caller: what the types rule out can still come.
const broken = { issue: 1 } as never;
test('news that cannot be written down is dropped', () => assert.doesNotThrow(() => newsStarted('t', 'm', undefined, broken)));
test('a message whose text cannot be made was not delivered', () => assert.equal(telegramSendNow('t', 'm', '', false, broken), false));
