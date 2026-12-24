import { inWorld } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { pictureKind, picturesTable, readPictures } from '../../src/lib/pictures.ts';

const dir = inWorld('shots');
fs.mkdirSync(dir);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const put = (name: string, data: Buffer | string): string => { fs.writeFileSync(path.join(dir, name), data); return path.join(dir, name); };
put('one.png', PNG);

test('a picture is known by what it holds, not by its name', () => {
  assert.deepEqual([put('a.txt', PNG), put('b', Buffer.from([0xff, 0xd8, 0xff, 0xe0])), put('c', 'RIFF1234WEBPxx')].map(pictureKind), ['png', 'jpg', 'webp']);
  assert.deepEqual([put('env.png', 'TOKEN=1'), put('x.svg', '<svg onload="x"/>'), put('empty.png', ''), path.join(dir, 'none.png'), dir].map(pictureKind), ['', '', '', '', '']);
  fs.symlinkSync(path.join(dir, 'one.png'), path.join(dir, 'link.png'));
  assert.equal(pictureKind(path.join(dir, 'link.png')), '');
  assert.equal(pictureKind(put('large.png', Buffer.concat([PNG, Buffer.alloc(5_000_000)]))), '');
});
const reply = (pictures: unknown): string => `Text\n\`\`\`json\n${JSON.stringify({ criteria: [], pictures })}\n\`\`\``;
test('what the tester names counts when it is there; the rest is left out', () => {
  const good = { file: 'one.png', shows: 'The list\nwith a filter', how: 'Open /list' };
  assert.deepEqual(readPictures(reply([good, good, null, 3, { file: '../shots/one.png', shows: 'x' }, { file: 'env.png', shows: 'x' }, { file: 'a.txt' }, { file: '.a', shows: 'x' }]), dir),
    [{ file: 'one.png', shows: 'The list with a filter', how: 'Open /list', before: false }]);
  assert.deepEqual([readPictures('no json', dir), readPictures(reply('one.png'), dir), readPictures(reply(undefined), dir)], [[], [], []]);
  for (let i = 0; i < 9; i++) put(`p${i}.png`, PNG);
  assert.equal(readPictures(reply(Array.from({ length: 9 }, (_, i) => ({ file: `p${i}.png`, shows: 'x' }))), dir).length, 6);
});
test('the table says what the pictures show, and nothing in it has an effect', () => {
  const text = picturesTable([{ shows: 'A | list](https://x.test) ![y] <img> @someone', before: '', after: 'https://github.com/me/demo/blob/c/1-after.png?raw=true' }]);
  const row = text.split('\n')[2]!;
  assert.equal(row.split('|').length, 5, row);
  assert.match(row, /\| no picture \| !\[After: A list.*\]\(https:\/\/github\.com\/me\/demo\/blob\/c\/1-after\.png\?raw=true\) \|$/);
  assert.ok(!/<img|@someone|:\/\/x\.test/.test(row), row);
});
