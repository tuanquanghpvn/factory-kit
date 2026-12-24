// factory-explain - what is known here of a pull request, and a page about it that stays on this machine.
//
//   factory explain N                 as JSON: the runs on that pull request, what the tester saw, its
//                                     pictures by name, the attempts at a goal, and where the page goes
//   factory explain N --page FILE     make the page: FILE holds its body as HTML. <img src="picture:NAME">
//                                     becomes the picture of that name. Prints the path of the page
//   ... --repo OWNER/NAME             a pull request of that repository
//
// Nothing is published: the page is one file in the hub, pages/<owner__repo>-pr-N.html, that loads
// nothing from anywhere and runs no script. /factory:explain writes its body.
import fs from 'node:fs';
import path from 'node:path';
import { takeRepo } from '../lib/at-repo.ts';
import { loadConfig } from '../lib/config.ts';
import { isFile, readJson, readJsonLines, readText, writeAtomic } from '../lib/files.ts';
import { viewPr } from '../lib/github.ts';
import { die, out, say, usage, valueOf } from '../lib/io.ts';
import { enterRepo, inData, inHub, kit } from '../lib/kit.ts';
import { pictureKind } from '../lib/pictures.ts';
import { requireCommands } from '../lib/proc.ts';
import type { RunJson } from '../lib/run-json.ts';
import type { Trial } from '../lib/tester.ts';

interface Named { name: string; shows: string; when: 'before' | 'after'; file: string }

/** The last try of the running app in the runs of a pull request that is still here. */
function lastTrial(runs: readonly RunJson[]): { trial: Trial; dir: string } | null {
  for (const r of runs.toReversed()) {
    for (let k = r.tester?.length ?? 0; k > 0; k--) {
      const dir = inData('runs', path.basename(r.run_id), 'tester', String(k));
      const trial = readJson<Trial>(path.join(dir, 'report.json'));
      if (trial) return { trial, dir };
    }
  }
  return null;
}
function picturesOf(t: { trial: Trial; dir: string } | null): Named[] {
  return (t?.trial.pictures ?? []).flatMap((p, i) => (['before', 'after'] as const).flatMap((when) => {
    const file = path.join(t!.dir, when === 'before' ? 'before' : 'screenshots', path.basename(p.file));
    return (when === 'after' || p.before) && pictureKind(file) ? [{ name: `${i + 1}-${when}`, shows: p.shows, when, file }] : [];
  }));
}

const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
// Without scripts and without a way out: what a page is made of can come from anyone who wrote code or a comment.
const POLICY = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'";
const STYLE = `:root{color-scheme:light dark}body{font:16px/1.55 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem}
h1{line-height:1.25}img,svg{max-width:100%;height:auto}img{border:1px solid #8886}pre{overflow:auto;padding:.75rem;background:#8882}
code{font-family:ui-monospace,monospace;font-size:.9em}table{border-collapse:collapse}td,th{border:1px solid #8886;padding:.35rem .6rem;text-align:left;vertical-align:top}`;

function page(title: string, url: string, body: string, pictures: readonly Named[]): string {
  const bad = /<\s*\/?\s*(script|meta|link|base|iframe|frame|object|embed|form|html|head|body)\b/i.exec(body);
  if (bad) die(`the body of the page may not hold <${bad[1]!.toLowerCase()}>`);
  const data = (src: string): string => {
    if (/^data:image\//i.test(src)) return src;
    // Any other would show as broken: the page loads nothing.
    const name = /^picture:(.*)$/.exec(src)?.[1] ?? die(`an <img> needs src="picture:NAME", not ${src ? `'${src.slice(0, 80)}'` : 'none'}`);
    const p = pictures.find((x) => x.name === name) ?? die(`no picture '${name}': there ${pictures.length ? `are ${pictures.map((x) => x.name).join(', ')}` : 'are none'}`);
    return `data:image/${pictureKind(p.file).replace('jpg', 'jpeg')};base64,${fs.readFileSync(p.file).toString('base64')}`;
  };
  const filled = body.replace(/<img\b((?:"[^"]*"|'[^']*'|[^"'>])*)>?/gi, (_, attributes: string) => {
    let src = '';
    const others = attributes.replace(/([^\s=/"'>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g, (all, name: string, value = '') => {
      if (name.toLowerCase() !== 'src') return all as string;
      src ||= String(value).replace(/^(["'])(.*)\1$/s, '$2').trim();
      return '';
    });
    return `<img src="${data(src).replaceAll('"', '&quot;')}"${others.trimEnd()}>`;
  });
  if (/(?:src|href)\s*=\s*["']?\s*picture:/i.test(filled)) die('picture:NAME works only as the src of an <img>');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}">
<meta name="viewport" content="width=device-width"><title>${escaped(title)}</title><style>${STYLE}</style></head>
<body><h1>${escaped(title)}</h1>
<p><a href="${escaped(url)}" rel="noreferrer">${escaped(url)}</a></p>
${filled}
</body></html>
`;
}

export default function explain(args: string[]): void {
  if (!args.length || args[0] === '-h' || args[0] === '--help') { out(usage(import.meta.filename)); return; }
  takeRepo(args);
  const number = args.shift() ?? '';
  if (!/^[1-9][0-9]*$/.test(number)) die('the number of a pull request is needed (see --help)');
  let from = '';
  for (let a = args.shift(); a !== undefined; a = args.shift()) {
    if (a === '--page') from = valueOf(args, a);
    else die(`unknown argument: ${a} (see --help)`);
  }
  loadConfig();
  requireCommands('gh');
  if (!kit.remote) enterRepo();
  const pr = viewPr(number, ['number', 'title', 'url', 'state', 'headRefName', 'headRefOid', 'baseRefName']) ?? die(`#${number} is no pull request that gh can read`);
  const runs = readJsonLines<RunJson>(inData('history', 'runs.jsonl')).filter((r) => r?.pr_url === pr.url);
  const tried = lastTrial(runs);
  const pictures = picturesOf(tried);
  const file = inHub('pages', `${kit.key}-pr-${pr.number}.html`);
  if (from) {
    writeAtomic(file, page(`#${pr.number} ${pr.title}`, pr.url, readText(from) ?? die(`cannot read ${from}`), pictures));
    fs.chmodSync(file, 0o600);
    say(file);
    return;
  }
  const last = runs.at(-1);
  say(JSON.stringify({
    ...pr, page: file,
    runs: runs.map((r) => ({ run: r.run_id, outcome: r.outcome, folder: inData('runs', path.basename(r.run_id)) })),
    // sha: the commit it used; another one than headRefOid: the code has changed since.
    tester: tried ? { sha: tried.trial.sha, report: path.join(tried.dir, 'report.json') } : null,
    pictures,
    goal: last?.goal ? { metric: last.goal.metric, better: last.goal.better, baseline: last.goal.baseline?.median ?? null, now: last.goal.now?.median ?? null,
      target: last.goal.target, attempts: last.goal.attempts.map((a) => ({ number: a.number, what: a.what, result: a.result, why: a.why, from: a.from, to: a.to })) } : null,
    page_exists: isFile(file),
  }, null, 2));
}
