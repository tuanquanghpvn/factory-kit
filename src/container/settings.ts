// The settings of runs in a container (RUN_IN=container), and whether this machine can make one.
import net from 'node:net';
import { config, words } from '../lib/config.ts';
import { run, which } from '../lib/proc.ts';

export const inContainers = (): boolean => config.RUN_IN === 'container';

/** Of what every run needs to reach: Claude, and where the package managers get packages. */
const HOSTS = ['api.anthropic.com',
  'registry.npmjs.org', 'registry.yarnpkg.com', 'pypi.org', 'files.pythonhosted.org',
  'crates.io', 'index.crates.io', 'static.crates.io', 'proxy.golang.org', 'sum.golang.org', 'rubygems.org', 'index.rubygems.org',
  'repo.maven.apache.org', 'repo1.maven.org', 'plugins.gradle.org', 'repo.packagist.org', 'api.nuget.org'];
/** For src/container/proxy.cjs: "+" marks what the human added. */
export const allowedHosts = (): string[] => [...HOSTS, ...words(config.NETWORK_ALLOW).map((h) => `+${h}`)];
/** NAME, *.NAME or either with :PORT. An address is no name. */
export function validHost(text: string): boolean {
  const [, name = '', port] = /^(?:\*\.)?([A-Za-z0-9_][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*)(?::([0-9]{1,5}))?$/.exec(text) ?? [];
  return name !== '' && !net.isIP(name) && !/^[0-9.]+$/.test(name) && (port === undefined || (Number(port) > 0 && Number(port) < 65536));
}

/** How Claude Code signs in there: by the environment of the runner. A sign-in in a file or a keychain stays
 *  here, since the agents could read it, and a token that is renewed in there would end the one here. */
export const CLAUDE_SIGN_IN = ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'] as const;
const forClaude = [...CLAUDE_SIGN_IN, 'ANTHROPIC_BASE_URL'];
/** The names of what is passed on, for a session of Claude Code or for a reviewer, which can be another tool. */
export const signInNames = (who: 'claude' | 'reviewer'): string[] =>
  [...forClaude, ...(who === 'reviewer' ? ['CODEX_API_KEY', 'OPENAI_API_KEY'] : [])].filter((k) => process.env[k]);

/** Why a setting cannot be used, or ''. */
export function settingsProblem(): string {
  if (!/^(?:[1-9][0-9]*(?:\.[0-9]+)?|0\.[0-9]*[1-9][0-9]*)$/.test(config.RUN_CPUS)) return `RUN_CPUS must be a number of processors, such as 2 or 1.5, not '${config.RUN_CPUS}'`;
  if (!/^[1-9][0-9]*[mg]$/i.test(config.RUN_MEMORY)) return `RUN_MEMORY must be a number with m or g, such as 8g, not '${config.RUN_MEMORY}'`;
  if (!/^[A-Za-z0-9][\w./:@-]*$/.test(config.RUN_IMAGE)) return `RUN_IMAGE must name an image, not '${config.RUN_IMAGE}'`;
  const bad = words(config.NETWORK_ALLOW).filter((h) => !validHost(h));
  return bad.length ? `NETWORK_ALLOW: ${bad.map((h) => `'${h}'`).join(', ')}: each word is a host name, *.name for everything under it, and :port for another port than 443. No addresses` : '';
}

const NEEDED = ['node', 'git', 'bash', 'tar', 'claude'];
/** Why no run can work in a container here, or ''. Asks the engine, and starts the image once, without a network. */
export function containerProblem(): string {
  const wrong = settingsProblem();
  if (wrong) return wrong;
  // The files of the worktree get this user's id in there, and the kit must not be theirs to change.
  if (process.getuid?.() === 0) return 'RUN_IN=container does not work as root: run the factory as another user';
  if (!which('docker')) return 'RUN_IN=container needs the docker command';
  const engine = run('docker', ['version', '--format', '{{.Server.Version}} {{.Server.Os}}'], { stderr: 'keep' });
  if (engine.code !== 0) return `the container engine does not answer: ${engine.stderr.trim().split('\n').at(-1) ?? ''}`;
  const [version = '', os = ''] = engine.stdout.trim().split(' ');
  // Older ones leave this machine reachable from a network without a way out.
  if (Number.parseInt(version, 10) < 28 || os !== 'linux') return `RUN_IN=container needs Docker Engine 28 or later with Linux containers, not ${version} (${os})`;
  const image = config.RUN_IMAGE;
  if (run('docker', ['image', 'inspect', image, '--format', 'ok'], { stderr: 'keep' }).code !== 0) {
    return `the engine has no image '${image}' (RUN_IMAGE). Build it from the kit: docker build -f docker/Dockerfile -t ${image} .`;
  }
  const found = run('docker', ['run', '--rm', '--network', 'none', '--entrypoint', 'sh', image, '-c',
    `for c in ${NEEDED.join(' ')}; do command -v "$c" >/dev/null || echo "missing $c"; done; node -p 'const [a, b] = process.versions.node.split("."); a > 22 || (a == 22 && b >= 18) ? "node ok" : "missing Node 22.18 or later"'`], { stderr: 'keep' });
  const missing = found.stdout.split('\n').filter((l) => l.startsWith('missing ')).map((l) => l.slice(8));
  if (missing.length) return `the image '${image}' (RUN_IMAGE) lacks ${missing.join(', ')}`;
  if (!found.stdout.includes('node ok')) return `the image '${image}' (RUN_IMAGE) does not start: ${found.stderr.trim().split('\n')[0] ?? ''}`;
  if (!CLAUDE_SIGN_IN.some((k) => process.env[k])) {
    return `no sign-in for Claude Code to give to a container: set ${CLAUDE_SIGN_IN.slice(0, 2).join(' or ')} where the factory starts ("claude setup-token" makes the first). A sign-in in the keychain or in a file of this machine is not passed on`;
  }
  return '';
}
