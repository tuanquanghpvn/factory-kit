// --repo OWNER/NAME: a command for another repository than the one of the current folder. It runs in the
// checkout that the hub has registered. Without one on this machine kit.remote names the repository, and
// gh reaches it: what needs a checkout then refuses (repoProblem).
import os from 'node:os';
import { ghJson } from './github.ts';
import { die } from './io.ts';
import { inHub, kit, repoKeyOfUrl, useRepo } from './kit.ts';
import { hubRepos } from './loop.ts';

/** Takes --repo out of ARGS and points the kit there. Before loadConfig, which reads that repository's
 *  settings. */
export function takeRepo(args: string[]): void {
  const at = args.indexOf('--repo');
  if (at < 0) return;
  const [, name = ''] = args.splice(at, 2);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*\/[A-Za-z0-9._-]+$/.test(name)) die('--repo needs OWNER/NAME');
  if (args.includes('--repo')) die('--repo: one repository at a time');
  const key = repoKeyOfUrl(name) ?? '';
  // GitHub does not tell upper from lower case in a name.
  const here = hubRepos().find((r) => r.key.toLowerCase() === key.toLowerCase());
  if (here) {
    delete process.env['GH_REPO'];   // gh, too, goes by the checkout
    process.env['FACTORY_REPO'] = here.checkout;
    useRepo(here.checkout);
    return;
  }
  const found = ghJson<{ nameWithOwner: string }>(['repo', 'view', name, '--json', 'nameWithOwner'])?.nameWithOwner
    ?? die(`${name} is not set up on this machine, and gh cannot reach it either: is the name right, and may this account see it?`);
  // Not a folder of any repository: neither git nor gh may take the current one for it.
  process.chdir(os.tmpdir());
  process.env['GH_REPO'] = found;
  delete process.env['FACTORY_REPO'];
  const theirs = repoKeyOfUrl(found) ?? '';
  Object.assign(kit, { repo: '', key: theirs, data: inHub('repos', theirs), remote: found });
}
