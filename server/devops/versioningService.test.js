import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGitLog } from './versioningService.js';

test('Git release log parser accepts normalized records', () => {
  const parsed = parseGitLog(
    `${'a'.repeat(40)}\x1fabc1234\x1fMario Rossi\x1f2026-12-06T12:00:00+01:00\x1fRelease iniziale\x1e`
    + `${'b'.repeat(40)}\x1fdef5678\x1fLuigi Bianchi\x1f2026-12-05T12:00:00+01:00\x1fCorrezione UI\x1e`,
  );
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].commitSha, 'a'.repeat(40));
  assert.equal(parsed[1].commitMessage, 'Correzione UI');
});

test('Git release log parser discards malformed metadata', () => {
  const parsed = parseGitLog('invalid\x1f123\x1fUser\x1fnot-a-date\x1fMessage\x1e');
  assert.deepEqual(parsed, []);
});
