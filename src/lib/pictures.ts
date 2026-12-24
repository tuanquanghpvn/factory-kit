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
const KINDS: [ext: string, matches: (b: Buffer) => boolean][] = [['png', isPng], ['jpg', isJpg], ['webp', isWebp]];

// A whole file of its kind: its parts follow each other up to the end, and nothing comes after it. What is in
// the parts (the metadata too) is not looked at.
const name = (b: Buffer, at: number): string => b.toString('latin1', at, at + 4);
function isPng(b: Buffer): boolean {
  if (!b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) || name(b, 12) !== 'IHDR') return false;
  for (let at = 8; at + 12 <= b.length;) {
    const type = name(b, at + 4);
    at += 12 + b.readUInt32BE(at);
    if (type === 'IEND') return at === b.length;
  }
  return false;
}
function isJpg(b: Buffer): boolean {
  if (b[0] !== 0xff || b[1] !== 0xd8) return false;
  const alone = (m: number): boolean => m === 0x01 || (m >= 0xd0 && m <= 0xd7);   // markers without a size
  let scans = 0;
  for (let at = 2; at + 1 < b.length;) {
    const mark = b[at + 1]!;
    if (b[at] !== 0xff) return false;
    if (mark === 0xff) { at++; continue; }   // filling
    at += 2;
    if (mark === 0xd9) return scans > 0 && at === b.length;
    if (alone(mark)) continue;
    if (at + 2 > b.length || b.readUInt16BE(at) < 2) return false;
    at += b.readUInt16BE(at);
    if (mark !== 0xda) continue;
    scans++;   // the picture itself, up to the next marker
    while (at + 1 < b.length && !(b[at] === 0xff && b[at + 1] !== 0 && !alone(b[at + 1]!))) at++;
  }
  return false;
}
function isWebp(b: Buffer): boolean {
  if (name(b, 0) !== 'RIFF' || name(b, 8) !== 'WEBP' || !/^VP8[ LX]$/.test(name(b, 12)) || b.readUInt32LE(4) + 8 !== b.length) return false;
  let at = 12;
  while (at + 8 <= b.length) { const size = b.readUInt32LE(at + 4); at += 8 + size + size % 2; }
  return at === b.length;
}
/** png, jpg or webp by what the file holds, not by its name; '' for anything else, a link, and a file that is too
 *  large or cannot be read. */
export function pictureKind(file: string): string {
  const s = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!s?.isFile() || s.size > MOST_BYTES) return '';
  let data: Buffer;
  try { data = fs.readFileSync(file); } catch { return ''; }
  return KINDS.find(([, matches]) => matches(data))?.[0] ?? '';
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
