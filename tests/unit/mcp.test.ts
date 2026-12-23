import { inWorld, repo, write } from './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { config } from '../../src/lib/config.ts';
import { agentMcp } from '../../src/lib/mcp.ts';

test('CLAUDE_EXTRA_ARGS that choose servers win', () => {
  write(inWorld('.claude.json'), '{"mcpServers":{}}');
  config.CLAUDE_EXTRA_ARGS = '--mcp-config mine.json';
  assert.deepEqual(agentMcp(inWorld('mcp.json'), [], repo).args, []);
  config.CLAUDE_EXTRA_ARGS = '';
});
