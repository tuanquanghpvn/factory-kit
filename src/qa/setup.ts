// What QA needs on this machine and in the repository: the skill verify-dev, the QA_ settings and the test accounts.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../lib/config.ts';
import { readText } from '../lib/files.ts';
import { mdSection } from '../lib/issues.ts';
import { inData, kit } from '../lib/kit.ts';
import { git } from '../lib/proc.ts';
import { validHost } from '../lib/qa-guard.ts';
import { testerRules } from '../lib/tester.ts';
import { linesOf, scrubSecrets } from '../lib/text.ts';

/** The skill of the repository that says how to use DEV. Another name than the tester's, which it does not turn on. */
export const DEV_SKILL = '.claude/skills/verify-dev';
export const accountsFile = (): string => inData('qa.env');

/** The test accounts: NAME=value lines, never run as shell. None without the file: not every product has a sign-in. */
export function readAccounts(file = accountsFile()): Record<string, string> | { problem: string } {
  const text = readText(file);
  if (text === null) return fs.existsSync(file) ? { problem: `${file} cannot be read` } : {};
  if (fs.statSync(file).mode & 0o077) return { problem: `${file} can be read by others: run chmod 600 on it` };
  const found: Record<string, string> = {};
  for (const [i, line] of linesOf(text.replaceAll('\r', '')).entries()) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const [, name = '', raw = ''] = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line) ?? [];
    // Only the line number: the line can hold the secret.
    if (!/^QA_[A-Z0-9_]+$/.test(name)) return { problem: `${file}, line ${i + 1}: write QA_NAME=value, with a name of capitals that begins with QA_` };
    const value = /^(["'])(.*)\1\s*$/.exec(raw)?.[2] ?? raw.trim();
    if (value.length < 4) return { problem: `${file}, line ${i + 1}: the value of ${name} is missing, or too short to be kept out of reports (4 characters)` };
    found[name] = value;
  }
  return found;
}
export const hasProblem = (a: Record<string, string> | { problem: string }): a is { problem: string } => 'problem' in a;

const inJson = (text: string): string => JSON.stringify(text).slice(1, -1);
/** Takes these values out of a text, in the forms in which they can turn up, and all that looks like a secret. */
export function scrubber(accounts: Readonly<Record<string, string>>): (text: string) => string {
  const lower = (text: string): string => text.replace(/%[0-9A-F]{2}/g, (c) => c.toLowerCase());
  const inShell = (text: string): string => text.replaceAll("'", "'\\''");
  const forms = Object.entries(accounts).flatMap(([name, v]) =>
    [v, lower(encodeURIComponent(v)), lower(new URLSearchParams({ v }).toString().slice(2)), inShell(v), inShell(inJson(v)), encodeURIComponent(v), encodeURIComponent(v).replaceAll('%20', '+'), new URLSearchParams({ v }).toString().slice(2), inJson(v), inJson(inJson(v)), Buffer.from(v).toString('base64').replace(/=+$/, '')].map((form) => [form, name] as const));
  const longest = [...new Map(forms)].sort(([a], [b]) => b.length - a.length);   // one can be a part of another
  return (text) => scrubSecrets(longest.reduce((t, [form, name]) => t.replaceAll(form, () => `[${name}]`), text), { quiet: true });
}

export interface DevSkill { text: string; onBase: boolean }
/** That of the base branch as it is on GitHub, which the team approved; else the one in this checkout. */
export function devSkill(base: string): DevSkill | null {
  const file = `${DEV_SKILL}/SKILL.md`;
  const approved = git(['show', `refs/remotes/origin/${base}:${file}`], kit.repo);
  if (approved !== null) return { text: approved, onBase: true };
  const own = readText(path.join(kit.repo, file));
  return own === null ? null : { text: own, onBase: false };
}
/** The items of its section "Main flows". */
export const mainFlows = (skill: string): string[] =>
  linesOf(mdSection('Main flows', skill)).flatMap((l) => /^(?:[-*+]|[0-9]+[.)])\s+(\S.*)$/.exec(l)?.[1]?.trim() ?? []);

export const qaHosts = (): string[] => config.QA_HOSTS.split(/[\s,]+/).filter(Boolean);
export const qaRules = (): string[] | { problem: string } => testerRules(config.QA_TOOLS, 'QA_TOOLS', 'QA');

/** What is missing or wrong; empty when QA can begin. */
export function setupProblems(skill: DevSkill | null): string[] {
  const rules = qaRules();
  const accounts = readAccounts();
  const bad = qaHosts().filter((h) => !validHost(h));
  return [
    ...(!skill ? [`${DEV_SKILL}/SKILL.md is not there: it says how to use DEV`]
      : mainFlows(skill.text).length ? [] : [`${DEV_SKILL}/SKILL.md has no list under "## Main flows"`]),
    ...(!qaHosts().length ? ['QA_HOSTS is empty: the hosts of DEV, such as dev.example.com']
      : bad.length ? [`QA_HOSTS: not a host: ${bad.join(', ')} (write dev.example.com, dev.example.com:8443 or *.dev.example.com)`] : []),
    ...(!Array.isArray(rules) ? [rules.problem] : rules.length ? [] : ['QA_TOOLS is empty: what the agent may use, such as Bash(curl:*) or mcp__playwright']),
    ...(config.QA_CHECK_CMD ? [] : ['QA_CHECK_CMD is empty: a command that ends with 0 when DEV can be used']),
    ...(hasProblem(accounts) ? [accounts.problem] : []),
  ];
}
