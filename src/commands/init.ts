// factory-init - set up this repository, and the first time this machine, for the factory.
//
//   factory init [--labels] [--relink]     this repository: data folder, config, checkout
//   factory init --exclude-from-backup     macOS: keep WORKTREE_ROOT out of Time Machine and Spotlight
//   factory init --shared [--force]        this repository's shared files, for you to commit:
//                                          .factory/config.conf (gates, test layout, limits,
//                                          from the detected language), docs/plans/README.md
//                                          (the task contract format) and a section in AGENTS.md
//
// Called by /factory:init. Without --shared it writes under the hub
// (~/.factory-hub) and WORKTREE_ROOT only; nothing inside the repository.
//   --labels   also create the factory:* labels on GitHub (idempotent)
//   --relink   register this checkout for the repository, replacing another one
//   --force    with --shared: rewrite .factory/config.conf and docs/plans/README.md
import fs from 'node:fs';
import path from 'node:path';
import { config, detectLanguage, languagePreset, loadConfig, SHARED_CONFIG_REL, SHARED_KEYS } from '../lib/config.ts';
import { isFile, readText, writeAtomic } from '../lib/files.ts';
import { die, log, out, say, usage } from '../lib/io.ts';
import { ensureDataDirs, enterRepo, inData, inKit, installHubCommand, kit } from '../lib/kit.ts';
import { git, requireCommands, run } from '../lib/proc.ts';
import { linesOf } from '../lib/text.ts';
import { createLabels } from '../lib/labels.ts';

const DECISIONS = `# Factory decisions

Changes to this repository's factory setup (config, prompt overrides, permissions, what
work to send), each with the evidence behind it. Written by \`/factory:improve\` after
you approve a proposal, or by you. Newest first.

<!-- ## YYYY-MM-DD short title
- Change: file and what changed
- Evidence: pattern, run ids, numbers
- Expected: which number should move, and how
- Check again: date or "after N runs" -->
`;

/** The kit's defaults, each commented out, below a header that says whose file this is. */
function ownConfig(): string {
  const lines = linesOf(fs.readFileSync(inKit('defaults.conf'), 'utf8'));
  const settings = lines.slice(lines.indexOf('') + 1)
    // REVIEWERS shows an example, as its default is empty.
    .map((l) => (l === 'REVIEWERS=""' ? 'REVIEWERS="codex"         # for example: Codex reads every change, your code goes to OpenAI' : l))
    .map((l) => l.replace(/^[A-Z_]+=/, '# $&'));
  return [`# The factory's config for ${kit.key} on this machine. Never committed.`,
    "# Uncomment and change only what differs from the kit's defaults.conf.", '', ...settings, ''].join('\n');
}

function sharedConfig(): string {
  const language = config.LANGUAGE === 'node' || config.LANGUAGE === 'go' || config.LANGUAGE === 'rust' || config.LANGUAGE === 'python'
    ? config.LANGUAGE : detectLanguage(kit.repo);
  return `# The factory's settings for this repository, shared by everyone who builds it.
# Committed with the code. Read as plain KEY=VALUE lines (never run as a script),
# and only these keys: ${SHARED_KEYS.join(' ')}.
# Who may queue work, budgets, tools and models stay in each person's hub.
# PROTECTED_GLOBS here adds to the kit's protected paths; it cannot remove one.
# Docs: https://github.com/tuanquanghpvn/factory-kit/blob/main/docs/configuration.md#shared-settings

LANGUAGE=${language}

# Detected for ${language}. Change them to what this repository really uses; the gates must
# be green on the base branch before the factory starts work.
${Object.entries(languagePreset(language, kit.repo)).map(([k, v]) => `${k}='${v}'\n`).join('')}
# Where task contracts live (factory plan validate).
CONTRACT_GLOBS="docs/plans/*.md"

# Limits a reviewer can live with (lines added plus removed).
# MAX_CHANGED_LINES=400
# MAX_TEST_LINES=800
# GENERATED_GLOBS="**/__snapshots__/** **/*.snap"
# PROTECTED_GLOBS="src/auth/**"

# The principles documents that the agents are pointed to and may not change.
# PRINCIPLES="product:docs/PRODUCT.md design:docs/DESIGN.md threats:docs/THREAT_MODEL.md"
`;
}

/** TEXT with SECTION between the kit's markers, at the end when it has none. */
function withSection(text: string, section: string): string {
  const [begin, end] = ['<!-- factory-kit:begin -->', '<!-- factory-kit:end -->'];
  const lines = linesOf(text);
  const from = lines.indexOf(begin);
  const to = lines.indexOf(end, from + 1);
  if (from < 0 || to < 0) return `${text && `${text}\n`}${begin}\n${section}${end}\n`;
  return `${[...lines.slice(0, from + 1), ...linesOf(section), ...lines.slice(to)].join('\n')}\n`;
}

/** The repository's shared factory files, in the checkout, for the human to review and commit.
 *  Existing files are kept unless FORCE; the section in AGENTS.md is always brought up to date. */
function writeSharedFiles(force: boolean): void {
  const wrote: string[] = [];
  const put = (file: string, text: () => string, hint = ''): void => {
    if (isFile(file) && !force) { log(`kept ${file}${hint}`); return; }
    writeAtomic(file, text());
    wrote.push(file);
  };
  put(SHARED_CONFIG_REL, sharedConfig, ' (--force rewrites it)');
  put('docs/plans/README.md', () => fs.readFileSync(inKit('templates', 'plans-readme.md'), 'utf8'));
  const before = readText('AGENTS.md');
  const after = withSection(before ?? '', fs.readFileSync(inKit('templates', 'agents-section.md'), 'utf8'));
  if (after !== before) { fs.writeFileSync('AGENTS.md', after); wrote.push('AGENTS.md'); }

  const ignored = git(['check-ignore', '-v', SHARED_CONFIG_REL]);
  if (ignored) log(`warning: git ignores ${SHARED_CONFIG_REL} (${ignored}): remove that ignore rule so the file can be committed`);
  if (!wrote.length) { say('nothing changed'); return; }
  say(`wrote: ${wrote.join(' ')}
next:  review them, make the gates green (factory gates full), then commit:
       git add .factory/config.conf docs/plans/README.md AGENTS.md && git commit -m 'chore: factory settings'`);
}

function excludeFromBackup(): void {
  if (process.platform !== 'darwin') { log('only on macOS: nothing to do'); return; }
  const root = config.WORKTREE_ROOT;
  fs.mkdirSync(root, { recursive: true });
  if (run('tmutil', ['addexclusion', root]).code === 0) log(`Time Machine: ${root} excluded`);
  fs.writeFileSync(path.join(root, '.metadata_never_index'), '');
  log(`Spotlight: ${root} not indexed`);
}

function setUpRepository(): void {
  ensureDataDirs();
  const settings = inData('config.conf');
  if (isFile(settings)) log(`kept ${settings}`);
  else { writeAtomic(settings, ownConfig()); log(`created ${settings}`); }
  const decisions = inData('decisions.md');
  if (!isFile(decisions)) { writeAtomic(decisions, DECISIONS); log(`created ${decisions}`); }
}

export default function init(args: string[]): void {
  if (args.includes('-h') || args.includes('--help')) { out(usage(import.meta.filename)); return; }
  loadConfig();
  const unknown = args.find((a) => !['--labels', '--relink', '--exclude-from-backup', '--shared', '--force'].includes(a));
  if (unknown !== undefined) die(`unknown argument: ${unknown}`);
  if (args.includes('--relink')) process.env['FACTORY_RELINK'] = '1';
  requireCommands('git');
  if (args.includes('--exclude-from-backup')) { excludeFromBackup(); return; }
  enterRepo();
  if (args.includes('--shared')) { writeSharedFiles(args.includes('--force')); return; }

  setUpRepository();
  fs.mkdirSync(config.WORKTREE_ROOT, { recursive: true });
  installHubCommand();
  if (args.includes('--labels') && !createLabels()) log('could not create the labels; run `factory init --labels` again later');

  say(`repository: ${kit.key} (${kit.repo})\ndata:       ${kit.data}\nworktrees:  ${kit.worktrees}`);
  const bin = path.join(kit.hub, 'bin');
  if (!(process.env['PATH'] ?? '').split(':').includes(bin)) {
    say(`terminal:   add to your shell profile, then open a new terminal:\n            export PATH="${bin}:$PATH"`);
  }
}
