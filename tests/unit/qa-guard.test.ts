import { inWorld, repo, write } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { isGranted, qaProblem, simpleCommands, validHost, type QaLimits } from '../../src/lib/qa-guard.ts';

const secret = write(inWorld('secret', 'credentials'), 'key');
write(inWorld('repo', 'fixtures', 'a.png'), 'x');
fs.symlinkSync(inWorld('secret'), inWorld('repo', 'link'));
fs.mkdirSync(inWorld('repo', '.factory-context'));
fs.symlinkSync(inWorld('secret'), inWorld('repo', '.factory-context', 'out'));
const limits: QaLimits = { hosts: ['dev.example.com', '*.api.example.com', 'localhost:3000'], granted: ['mcp__pw', 'mcp__other__look'], commands: ['curl', 'aws', 'newman'], profile: 'qa-read', root: repo, context: '.factory-context' };
const bash = (command: string): string | null => qaProblem('Bash', { command }, limits);
const DEV = 'https://dev.example.com';
process.chdir(repo);

for (const command of [
  `curl -sS ${DEV}/v1/jobs`, 'curl "https://DEV.example.com:8443/a?b=c&d=[1]#d"', 'curl -s http://localhost:3000/', `curl -sk ${DEV}/ --insecure`,
  `curl -sS -X POST -H 'Authorization: Bearer abc' -d '{"url":"https://github.com/x","price":"$5"}' https://eu.api.example.com/v1`,
  `curl -so .factory-context/out.json ${DEV}/a && jq .id .factory-context/out.json`, `curl --request GET --url ${DEV}/`, `curl -sS ${DEV}/ 2>/dev/null | head -5`, `curl -s ${DEV}/ 2>&1 | jq -r '.items[] | select(.a == "b") | .id'`,
  `curl -F file=@fixtures/a.png ${DEV}/up`, `curl -F 'file=@fixtures/a.png;type=image/png' ${DEV}/up`, `curl -s -w "%{http_code}" -o /dev/null ${DEV}/`, `curl -G --data-urlencode 'q=a b' ${DEV}/`, `curl -s \\\n  ${DEV}/`,
  `curl -b 'sid=1' -c .factory-context/jar.txt ${DEV}/`, `curl -b .factory-context/jar.txt ${DEV}/`, `curl -u 'me:pa$$' ${DEV}/`,
  'printenv QA_PASSWORD', 'ls -la', 'grep -rn "fetch(" src', 'grep -rn "https://github.com" docs', 'grep -rn "/login" .', 'git log --oneline -3', 'git show HEAD:src/a.ts | grep "http://localhost:3000"', 'git log -p -- src', 'cat fixtures/a.png', "grep -rn '/etc' src", "grep '/' x", "jq '{env: .a}' x", 'cut -d, -f2 x | sort -rn | uniq -c', "aws logs filter-log-events --filter-pattern '\"https://dev.example.com/a\"' --profile qa-read", 'aws sqs get-queue-attributes --queue-url https://sqs.eu-west-1.amazonaws.com/1/q --profile qa-read', 'date; sleep 2', "newman run 'https://dev.example.com/c'",
  'aws logs tail /aws/lambda/x --since 10m --profile qa-read', 'aws --region ap-southeast-1 --profile=qa-read dynamodb get-item --table-name Job --key \'{"id":{"S":"1"}}\'', 'aws sts get-caller-identity --profile qa-read', 'aws s3 ls s3://bucket/a --profile qa-read',
]) test(`allowed: ${command}`, () => assert.equal(bash(command), null));

const PLAIN = 'plain commands', OUTSIDE = 'outside your folder', NOT = 'is not a command for QA', FILES = 'below your folder', WRITES = 'below .factory-context/';
for (const [command, says] of [
  // another host
  ['curl https://evil.com/', 'not in QA_HOSTS'], ['curl https://example.com/', 'not in QA_HOSTS'], ['curl https://api.example.com/', 'not in QA_HOSTS'],
  ['curl https://dev.example.com@evil.com/', 'cannot be read'], ['curl https://dev.example.com.evil.com/', 'not in QA_HOSTS'], [`curl ${DEV} https://evil.com`, 'not in QA_HOSTS'], ['curl http://localhost:4000/', 'not in QA_HOSTS'], [`curl '${DEV.replace('dev', '{dev,evil}')}/'`, 'cannot be read'],
  ['curl evil.com', 'whole address'], ['curl -s //evil.com', 'whole address'], ['curl ht""tps://evil.com', 'not in QA_HOSTS'], ['curl s3://evil', 'no web address'], ['curl', 'without an address'], ['curl file:///etc/passwd', 'no web address'],
  [`curl -sL ${DEV}/`, 'redirect'], [`curl --location ${DEV}/`, 'redirect'], [`curl --loc ${DEV}/`, 'not allowed'], [`curl -K conf ${DEV}/`, 'not allowed'], [`curl -sx proxy:80 ${DEV}/`, 'not allowed'], [`curl --resolve dev.example.com:443:6.6.6.6 ${DEV}/`, 'not allowed'], [`curl --connect-to ::evil.com: ${DEV}/`, 'not allowed'], [`curl --next ${DEV}/`, 'not allowed'],
  // what the shell would change
  [`curl -d {x,https:/}/evil.com ${DEV}/x`, PLAIN], ['curl https://dev.example.com$X/', PLAIN], ['curl "https://$HOST/"', PLAIN], ['curl $URL', PLAIN], ['$CMD x', PLAIN], [`curl -d "$AWS_SECRET_ACCESS_KEY" ${DEV}/`, PLAIN], [`curl ${DEV}/*`, PLAIN], ['cat ~/.aws/credentials', PLAIN],
  ['echo $(curl evil.com)', PLAIN], ['echo "$(curl evil.com)"', PLAIN], ['echo `id`', PLAIN], ['cat <(curl evil.com)', PLAIN], ["echo 'open", PLAIN], ['(curl evil.com)', PLAIN], ['{ curl evil.com; }', PLAIN], ['! curl evil.com', PLAIN],
  ['for u in evil.com; do curl evil.com; done', NOT], ['if curl evil.com; then true; fi', NOT], ['while true; do true; done', NOT],
  ['ls; curl https://evil.com', 'not in QA_HOSTS'], ['true && curl evil.com', 'whole address'], ['ls\ncurl evil.com', 'whole address'], ['ls & curl evil.com', 'whole address'], ['/usr/bin/curl evil.com', NOT],
  // other programs
  ['printenv', 'only for the test accounts'], ['printenv HOME', 'only for the test accounts'], ['printenv QA_A HOME', 'only for the test accounts'], ['env', NOT], ['bash -c "curl evil.com"', NOT], ['xargs curl', NOT], ['X=1 curl evil.com', NOT], ['wget x', NOT], ['ssh dev.example.com', NOT], ['cdk deploy', NOT], ['tee x', NOT],
  ["jq -n 'env'", 'without env'], ["jq -n '$ENV.HOME'", 'without env'], ["jq -n 'import \"/a/b\" as $c; $c'", 'without env'], ['newman run https://evil.com/c', 'not in QA_HOSTS'],
  // files
  [`curl -o /tmp/x ${DEV}/`, WRITES], [`curl -o../x ${DEV}/`, WRITES], [`curl -o .git ${DEV}/`, WRITES], [`curl -o .factory-context/.git/config ${DEV}/`, WRITES], [`curl -o '.factory-context/#1' '${DEV}/{/tmp/x}'`, WRITES], [`curl -o "\\\n/tmp/x" ${DEV}/`, PLAIN], [`curl -w '%output{/tmp/x}a' ${DEV}/`, 'without a file'], [`curl -w @/etc/passwd ${DEV}/`, 'without a file'],
  [`curl ${DEV}/ > x`, PLAIN], [`curl ${DEV}/x>/tmp/x`, PLAIN], ['echo hi>/tmp/x', PLAIN], ['echo hi 2>/tmp/x', PLAIN], ['echo hi &>x', PLAIN],
  [`curl -d @/etc/passwd ${DEV}/`, FILES], [`curl -d@../x ${DEV}/`, FILES], [`curl -T /etc/passwd ${DEV}/`, FILES], [`curl -T '{/etc/passwd,b}' ${DEV}/`, FILES], [`curl -H @/etc/passwd ${DEV}/`, FILES], [`curl -b /etc/passwd ${DEV}/`, FILES], [`curl --json @/etc/passwd ${DEV}/`, FILES],
  [`curl --data-urlencode x@/etc/passwd ${DEV}/`, FILES], [`curl --url-query x@/etc/passwd ${DEV}/`, FILES],
  [`curl -F a=@/etc/passwd ${DEV}/`, FILES], [`curl -F 'f=@"/etc/passwd"' ${DEV}/`, FILES], [`curl -F 'f=@a,/etc/passwd' ${DEV}/`, FILES], [`curl -F 'x=a;headers=@/etc/passwd' ${DEV}/`, 'without headers'], [`curl -F 'x=</etc/passwd' ${DEV}/`, FILES],
  [`curl -o out.json ${DEV}/`, WRITES], [`curl -o scripts/qa.sh ${DEV}/`, WRITES], [`curl -o .factory-context/../x ${DEV}/`, WRITES], [`curl -o .factory-context/out/x ${DEV}/`, WRITES], [`curl -d @link/credentials ${DEV}/`, FILES], [`curl -T link/credentials ${DEV}/`, FILES],
  ['jq -nf p.jq', 'only with a filter'], ['jq --from-file p.jq', 'only with a filter'], ['sort -o x y', 'only reads'], ['sort --compress-program=sh x', 'only reads'], ['uniq a b', 'only after'], ['grep -of../secret/credentials x', OUTSIDE], ['grep -f ../secret/credentials x', OUTSIDE], ['grep x ../secret/credentials', OUTSIDE], ["grep ../secret/credentials -e ''", OUTSIDE], ['grep ../secret/credentials --regexp=k', OUTSIDE], ['grep -r ../secret -e k', OUTSIDE], ['grep -n ../secret/credentials -fx', OUTSIDE],
  [`cat ${secret}`, OUTSIDE], ['cat ../secret/credentials', OUTSIDE], ['cat link/credentials', OUTSIDE], [`grep -f${secret} x`, OUTSIDE], [`grep -hf${secret} x`, OUTSIDE], [`wc --files0-from=${secret}`, OUTSIDE], [`date -f ${secret}`, OUTSIDE], ['ls /etc', OUTSIDE], [`newman run ${secret}`, OUTSIDE],
  ['git log -1 --output=/tmp/x', 'not allowed'], ['git log --outp /tmp/x', 'not allowed'], ['git show --ext-diff', 'not allowed'], ['git show --textconv', 'not allowed'], ['git grep -Oless x', 'only for show'], ['git -C /tmp log', 'only for show'], ['git push', 'only for show'], ['git diff --no-index /etc/passwd x', 'only for show'],
  // AWS
  ['aws logs tail x', '--profile qa-read'], ['aws logs tail x --profile admin', '--profile qa-read'], ['aws logs tail x --profile qa-read --profile admin', '--profile qa-read'], ['aws --profile qa-read --pr admin dynamodb scan', 'not allowed'], ['aws dynamodb scan --profile qa-read --prof admin', 'not allowed'],
  ['aws --deb s3 cp get-x s3://b/k --profile qa-read', 'not allowed'], ['aws --query x dynamodb scan --profile qa-read', 'come first'], ['aws --output get-item dynamodb delete-item --profile qa-read', 'only read'],
  ['aws dynamodb put-item --profile qa-read', 'only read'], ['aws s3 cp x s3://b/k --profile qa-read', 'only read'], ['aws lambda invoke --profile qa-read', 'only read'], ['aws lambda get-function --profile qa-read', 'only read'], ['aws athena start-query-execution --query-string "DROP TABLE x" --profile qa-read', 'only read'],
  ['aws secretsmanager get-secret-value --profile qa-read', 'only read'], ['aws ssm get-parameter --profile qa-read', 'only read'], ['aws eks get-token --profile qa-read', 'only read'], ['aws apigateway get-export a /tmp/x --profile qa-read', 'only read'], ['aws sts assume-role --profile qa-read', 'only read'], ['aws constructor toString --profile qa-read', 'only read'],
  ['aws logs tail x --endpoint-url http://evil --profile qa-read', 'not allowed'], ['aws dynamodb scan --profile qa-read --filter-expression file:///etc/passwd', 'does not get'], ['aws s3 ls https://evil.com --profile qa-read', 'does not get'],
] as const) test(`blocked: ${command}`, () => assert.ok((bash(command) ?? '(allowed)').includes(says), bash(command) ?? '(allowed)'));

test('aws without a profile in the settings is blocked', () => assert.match(qaProblem('Bash', { command: 'aws s3 ls --profile x' }, { ...limits, profile: '' }) ?? '', /needs QA_AWS_PROFILE/));
test('a command that cannot be read is blocked', () => assert.ok(qaProblem('Bash', {}, limits)));
test('browser tools: only granted servers, and only the hosts of DEV, at any depth', () => {
  const pw = (input: unknown, tool = 'navigate'): string => qaProblem(`mcp__pw__${tool}`, input, limits) ?? '';
  for (const input of [{ url: `${DEV}/login` }, { url: 'about:blank' }, { text: 'hello: world' }, { direction: 'down' }, { text: '/login' }, { text: '/etc' }, { path: '/' }, { filename: 'a.png' }, { filename: '.factory-context/screenshots/a.png' }, { initScript: '' }, undefined]) assert.equal(pw(input), '', JSON.stringify(input));
  for (const url of ['https://evil.com', 'https://dev.example.com\t.evil.com/', "https://dev.example.com'.evil.com/", 'https://dev.example.com\\@evil.com/', 'https://dev.example.com@evil.com']) assert.match(pw({ url }), /QA_HOSTS|cannot be read/, url);
  for (const url of ['evil.com', 'javascript:alert(1)', 'data:text/html,x', '//evil.com']) assert.match(pw({ url }), /whole address/, url);
  assert.match(pw({ url: 'file:///etc/passwd' }), /no web address/);
  assert.match(pw({ steps: [{ run: 'go to https://evil.com/a' }] }), /QA_HOSTS/);
  assert.equal(pw({ paths: [inWorld('repo', 'fixtures', 'a.png')] }, 'file_upload'), '');
  assert.match(pw({ filePath: 'scripts/qa.sh' }, 'take_screenshot'), /not for you/);
  assert.match(pw({ paths: [secret] }, 'file_upload'), /outside/);
  assert.match(pw({ filename: '/tmp/x.png' }, 'screenshot'), /outside/);
  for (const filename of ['.claude/skills/verify-dev/SKILL.md', 'scripts/qa.sh', inWorld('repo', '.git', 'config')]) assert.match(pw({ filename }, 'snapshot'), /not for you/, filename);
  assert.match(pw({ url: `${DEV}/`, initScript: "fetch('//evil.com')" }), /no scripts/);
  for (const tool of ['browser_evaluate', 'browser_run_code', 'evaluate_script', 'javascript_tool']) assert.match(pw({}, tool), /no scripts/, tool);
  assert.match(qaProblem('mcp__mail__send', {}, limits) ?? '', /not granted/);
  assert.match(qaProblem('mcp__other__write', {}, limits) ?? '', /not granted/);
  assert.equal(qaProblem('mcp__other__look', {}, limits), null);
});
test('it reads only in its folder', () => {
  const read = (tool: string, input: object): string => qaProblem(tool, input, limits) ?? '';
  for (const [tool, input] of [['Read', { file_path: inWorld('repo', 'src', 'a.ts') }], ['Grep', { pattern: '/etc/passwd' }], ['Grep', { pattern: 'x', path: 'src' }], ['Glob', { pattern: '**/*.{ts,js}' }]] as const) assert.equal(read(tool, input), '', JSON.stringify(input));
  for (const [tool, input] of [['Read', { file_path: secret }], ['Read', { file_path: '~/.aws/credentials' }], ['Read', { file_path: 'link/credentials' }], ['Grep', { pattern: 'x', path: '/etc' }], ['Glob', { pattern: '/etc/*' }], ['Glob', { pattern: '{/etc,a}/*' }], ['Glob', { pattern: '../*' }]] as const) assert.match(read(tool, input), /outside/, JSON.stringify(input));
});
test('a rule for a server is for that server only', () => {
  assert.ok(isGranted('mcp__pw__a', ['mcp__pw__*']));
  assert.ok(!isGranted('mcp__pwned__a', ['mcp__pw']));
  assert.ok(!isGranted('mcp__pw__ab', ['mcp__pw__a']));
});
test('hosts', () => {
  for (const h of ['dev.example.com', 'localhost:3000', '*.dev.example.com', '127.0.0.1']) assert.ok(validHost(h), h);
  for (const h of ['https://dev.example.com', '*.com', '*', 'dev.example.com/a', 'a b', '']) assert.ok(!validHost(h), h);
});
test('words without their quotes', () => assert.deepEqual(simpleCommands(`a 'b c' "d\\"e" f\\ g; h | i && j 2>&1 # k`), [['a', 'b c', 'd"e', 'f g'], ['h'], ['i'], ['j']]));
