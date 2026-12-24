import { inWorld } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { placeOfUrl } from '../../src/lib/kit.ts';
import { pictureKind, picturesTable, readPictures } from '../../src/lib/pictures.ts';

const dir = inWorld('shots');
fs.mkdirSync(dir);
const chunk = (type: string, size: number): Buffer => { const b = Buffer.alloc(12 + size); b.writeUInt32BE(size); b.write(type, 4, 'latin1'); return b; };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', 13), chunk('IDAT', 20), chunk('IEND', 0)]);
// A header, a scan with an escaped 0xff and a restart marker in it, the end.
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xda, 0, 3, 1, 9, 0xff, 0, 9, 0xff, 0xd0, 9, 0xff, 0xd9]);
const WEBP = Buffer.from('RIFF\x10\0\0\0WEBPVP8L\x03\0\0\0abc\0', 'latin1');
const put = (name: string, data: Buffer | string): string => { fs.writeFileSync(path.join(dir, name), data); return path.join(dir, name); };
put('one.png', PNG);

test('a picture is known by what it holds, not by its name', () => {
  assert.deepEqual([put('a.txt', PNG), put('b', JPG), put('c', WEBP)].map(pictureKind), ['png', 'jpg', 'webp']);
  assert.deepEqual([put('env.png', 'TOKEN=1'), put('x.svg', '<svg onload="x"/>'), put('empty.png', ''), path.join(dir, 'none.png'), dir].map(pictureKind), ['', '', '', '', '']);
  fs.symlinkSync(path.join(dir, 'one.png'), path.join(dir, 'link.png'));
  assert.equal(pictureKind(path.join(dir, 'link.png')), '');
  assert.equal(pictureKind(put('large.png', Buffer.concat([PNG, Buffer.alloc(5_000_000)]))), '');
});
test('only a whole picture counts, with nothing behind its end', () => {
  const token = Buffer.from('TOKEN=1');
  for (const [name, whole] of [['png', PNG], ['jpg', JPG], ['webp', WEBP]] as const) {
    assert.equal(pictureKind(put('whole', whole)), name);
    assert.equal(pictureKind(put('more', Buffer.concat([whole, token]))), '', `${name} with more`);
    for (let n = 0; n < whole.length; n++) assert.equal(pictureKind(put('cut', whole.subarray(0, n))), '', `${name} cut at ${n}`);
  }
  assert.equal(pictureKind(put('head.png', Buffer.concat([PNG.subarray(0, 8), token]))), '');
});
test('a picture that cannot be read is none', { skip: process.getuid?.() === 0 }, () => {
  fs.chmodSync(put('closed.png', PNG), 0);
  assert.equal(pictureKind(path.join(dir, 'closed.png')), '');
});
test('where a remote is: its host counts, and what is not sure is nowhere', () => {
  for (const url of ['https://github.com/Me/demo', 'https://me@github.com/me/demo.git', 'https://github.com:443/me/demo/', 'git@github.com:me/demo.git', 'ssh://git@github.com/me/demo.git', 'ssh://git@github.com:22/me/demo'])
    assert.equal(placeOfUrl(url), 'github.com/me/demo', url);
  for (const url of ['git@evil.test:me/demo.git', 'https://github.com@evil.test/me/demo', 'https://github.com.evil.test/me/demo', 'https://github.com/x/me/demo', 'https://github.com:8443/me/demo', 'work:me/demo.git'])
    assert.notEqual(placeOfUrl(url), 'github.com/me/demo', url);
  for (const url of ['/srv/me/demo.git', '../me/demo', 'me/demo', 'file:///github.com/me/demo', 'http://github.com/me/demo', 'git://github.com/me/demo', 'github.com::me/demo', 'ext::sh -c x', ''])
    assert.equal(placeOfUrl(url), '', url);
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
