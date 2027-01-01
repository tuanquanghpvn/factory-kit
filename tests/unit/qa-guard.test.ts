import './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isGranted, qaProblem, simpleCommands, validHost } from '../../src/lib/qa-guard.ts';

const limits = { hosts: ['dev.example.com', '*.api.example.com', 'localhost:3000'], granted: ['mcp__pw', 'mcp__other__look'], profile: 'qa-read' };
const bash = (command: string): string | null => qaProblem('Bash', { command }, limits);

for (const command of [
  'curl -sS https://dev.example.com/v1/jobs', 'curl https://DEV.example.com:8443/a?b=c#d', 'curl -s http://localhost:3000/',
  'curl -sS -X POST -H "Authorization: Bearer $QA_TOKEN" -d \'{"url":"https://dev.example.com/x"}\' https://eu.api.example.com/v1',
  'curl -so out.json https://dev.example.com/a && jq .id out.json', 'curl --request=GET --url https://dev.example.com/', 'curl -sS https://dev.example.com/ 2>/dev/null | head -5',
  'curl -s https://dev.example.com/$ID > out.txt 2>&1', 'curl -F file=@fixtures/a.png https://dev.example.com/up', 'curl -s -w "%{http_code}" -o /dev/null https://dev.example.com/',
  'printenv QA_PASSWORD', 'ls -la', 'grep -rn "fetch(" src', 'git log --oneline -3',
  'aws logs tail /aws/lambda/x --since 10m --profile qa-read', 'aws --region ap-southeast-1 --profile=qa-read dynamodb get-item --table-name Job --key \'{"id":{"S":"1"}}\'', 'aws sts get-caller-identity --profile qa-read', 'aws s3 ls s3://bucket/a --profile qa-read',
]) test(`allowed: ${command}`, () => assert.equal(bash(command), null));

for (const [command, says] of [
  ['curl https://evil.com/', 'not in QA_HOSTS'], ['curl https://example.com/', 'not in QA_HOSTS'], ['curl https://api.example.com/', 'not in QA_HOSTS'],
  ['curl https://dev.example.com@evil.com/', 'cannot be read'], ['curl https://dev.example.com$X/', 'cannot be read'], ['curl "https://$HOST/"', 'cannot be read'],
  ['curl https://dev.example.com.evil.com/', 'not in QA_HOSTS'], ['curl https://dev.example.com https://evil.com', 'not in QA_HOSTS'], ['curl http://localhost:4000/', 'not in QA_HOSTS'],
  ['curl evil.com', 'whole address'], ['curl -s //evil.com', 'whole address'], ['curl $URL', 'whole address'], ['curl ht""tps://evil.com', 'no web address'], ['curl ht""tp"s:/"/evil.com', 'not in QA_HOSTS'], ['curl s3://evil', 'whole address'], ['curl', 'without an address'], ['curl file:///etc/passwd', 'no web address'],
  ['curl -sL https://dev.example.com/', 'redirect'], ['curl --location https://dev.example.com/', 'not allowed'], ['curl -K conf https://dev.example.com/', 'not allowed'],
  ['curl -x proxy:80 https://dev.example.com/', 'not allowed'], ['curl --resolve dev.example.com:443:6.6.6.6 https://dev.example.com/', 'not allowed'], ['curl --connect-to ::evil.com: https://dev.example.com/', 'not allowed'], ['curl --next https://dev.example.com/', 'not allowed'],
  ['curl -o ~/.zshrc https://dev.example.com/', 'below the current folder'], ['curl -o../x https://dev.example.com/', 'below the current folder'], ['curl https://dev.example.com/ > /tmp/x', 'below the current folder'], ['curl https://dev.example.com/ >>~/.zshrc', 'below the current folder'],
  ['curl -d @/etc/passwd https://dev.example.com/', 'below the current folder'], ['curl -F a=@~/.ssh/id_rsa https://dev.example.com/', 'below the current folder'], ['curl -T ~/.netrc https://dev.example.com/', 'below the current folder'],
  ['ls; curl https://evil.com', 'not in QA_HOSTS'], ['true && curl evil.com', 'whole address'], ['/usr/bin/curl evil.com', 'whole address'], ['ls\ncurl evil.com', 'whole address'],
  ['echo $(curl evil.com)', 'plain commands'], ['echo "$(curl evil.com)"', 'plain commands'], ['echo `id`', 'plain commands'], ['cat <(curl evil.com)', 'plain commands'], ["echo 'open", 'plain commands'],
  ['printenv', 'only for the test accounts'], ['printenv HOME', 'only for the test accounts'], ['env', 'environment'], ['bash -c "curl evil.com"', 'another command'], ['xargs curl', 'another command'],
  ['X=1 curl https://dev.example.com', 'no variables'], ['$CMD x', 'written out'], ['wget https://dev.example.com', 'use curl'], ['ssh dev.example.com', 'use curl'], ['cdk deploy', 'use curl'],
  ['aws logs tail x', '--profile qa-read'], ['aws logs tail x --profile admin', '--profile qa-read'], ['aws logs tail x --profile qa-read --profile admin', '--profile qa-read'],
  ['aws dynamodb put-item --profile qa-read', 'does not only read'], ['aws s3 rm x --profile qa-read', 'does not only read'], ['aws lambda invoke --profile qa-read', 'does not only read'],
  ['aws --output get-item dynamodb delete-item --profile qa-read', 'does not only read'],
  ['aws secretsmanager get-secret-value --profile qa-read', 'closed'], ['aws ssm get-parameter --profile qa-read', 'closed'], ['aws lambda get-function --profile qa-read', 'not allowed'],
  ['aws sts assume-role --profile qa-read', 'only for get-caller-identity'], ['aws logs tail x --endpoint-url http://evil --profile qa-read', 'cannot be read|not in QA_HOSTS|not allowed'],
] as const) test(`blocked: ${command}`, () => assert.match(bash(command) ?? '(allowed)', new RegExp(says)));

test('aws without a profile in the settings is blocked', () => assert.match(qaProblem('Bash', { command: 'aws s3 ls --profile x' }, { ...limits, profile: '' }) ?? '', /needs QA_AWS_PROFILE/));
test('browser tools: only granted servers, and only the hosts of DEV, at any depth', () => {
  const pw = (input: unknown): string | null => qaProblem('mcp__pw__navigate', input, limits);
  assert.equal(pw({ url: 'https://dev.example.com/login' }), null);
  assert.equal(pw({ url: 'about:blank' }), null);
  assert.equal(pw({ text: 'hello: world' }), null);
  assert.match(pw({ url: 'https://evil.com' }) ?? '', /QA_HOSTS/);
  assert.match(pw({ url: 'evil.com' }) ?? '', /whole address/);
  assert.match(pw({ url: 'javascript:alert(1)' }) ?? '', /whole address/);
  assert.match(pw({ url: 'file:///etc/passwd' }) ?? '', /no web address/);
  assert.match(pw({ steps: [{ run: 'await page.goto("https://evil.com/a")' }] }) ?? '', /QA_HOSTS/);
  assert.match(qaProblem('mcp__mail__send', {}, limits) ?? '', /not granted/);
  assert.match(qaProblem('mcp__other__write', {}, limits) ?? '', /not granted/);
  assert.equal(qaProblem('mcp__other__look', {}, limits), null);
  assert.equal(qaProblem('Read', { file_path: 'x' }, limits), null);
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
test('words without their quotes', () => assert.deepEqual(simpleCommands(`a 'b c' "d\\"e" f\\ g; h | i && j 2>&1 # k`), [['a', 'b c', 'd"e', 'f g'], ['h'], ['i'], ['j', '2>&1']]));
