// The pictures that the tester took: which of them count, and how a pull request shows them.
import fs from 'node:fs';
import path from 'node:path';
import { parseJson } from './files.ts';
import { cleanText } from './reviewers.ts';
import { inertLine, lastJsonBlock } from './text.ts';

/** What the tester says of a picture that shows what people see now: tester/<n>/screenshots/<file>, and the
 *  same view before the change in tester/<n>/before/<file> when `before` is true. */
export interface Picture { file: string; shows: string; how: string; before: boolean }

const MOST = 6;
const MOST_BYTES = 5_000_000;
const KINDS: [ext: string, matches: (b: Buffer) => boolean][] = [
  ['png', (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ['jpg', (b) => b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))],
  ['webp', (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'],
];
/** png, jpg or webp by what the file holds, not by its name; '' for anything else, a link or a file that is too
 *  large. */
export function pictureKind(file: string): string {
  const s = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!s?.isFile() || s.size > MOST_BYTES) return '';
  const head = Buffer.alloc(12);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, head); } finally { fs.closeSync(fd); }
  return KINDS.find(([, matches]) => matches(head))?.[0] ?? '';
}

/** The pictures named in the last json block of a tester's reply that are in DIR, one for each file. What is not
 *  valid is left out: a picture never decides anything. */
export function readPictures(reply: string, dir: string): Picture[] {
  const given = (parseJson(lastJsonBlock(reply)) as { pictures?: unknown } | null)?.pictures;
  if (!Array.isArray(given)) return [];
  const text = (v: unknown): string => (typeof v === 'string' ? cleanText(v.replace(/\s+/g, ' '), 300).trim() : '');
  const found: Picture[] = [];
  for (const g of given as (Record<string, unknown> | null)[]) {
    const file = typeof g?.['file'] === 'string' ? g['file'] : '';
    const shows = text(g?.['shows']);
    if (!shows || !/^\w[\w.-]{0,99}$/.test(file) || found.some((p) => p.file === file) || !pictureKind(path.join(dir, file))) continue;
    found.push({ file, shows, how: text(g?.['how']), before: false });
  }
  return found.slice(0, MOST);
}

/** Where a picture is on GitHub. */
export interface Shown { shows: string; before: string; after: string }
/** Inside [ ] of an image and in a cell of a table. */
const words = (text: string): string => inertLine(text.replace(/[[\]\\`*_|]/g, ' '), 200);
/** As a table. It can be read without the pictures: each row says what they show. */
export function picturesTable(shown: readonly Shown[]): string {
  const image = (alt: string, url: string): string => (url ? `![${alt}](${url})` : 'no picture');
  return ['| What it shows | Before | After |', '|---|---|---|', ...shown.map((p) =>
    `| ${words(p.shows)} | ${image(`Before: ${words(p.shows)}`, p.before)} | ${image(`After: ${words(p.shows)}`, p.after)} |`)].join('\n');
}
