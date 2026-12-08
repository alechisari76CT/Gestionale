import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SYNCHRONIZATION_TIMEOUT_MS,
  SYNCHRONIZATION_TYPES,
} from './synchronizationService.js';

test('synchronization exposes exactly four approved directions', () => {
  assert.deepEqual(SYNCHRONIZATION_TYPES, {
    'application:pc-to-server': 'sync_application_pc_to_server',
    'application:server-to-pc': 'sync_application_server_to_pc',
    'archives:pc-to-server': 'sync_archives_pc_to_server',
    'archives:server-to-pc': 'sync_archives_server_to_pc',
  });
});

test('synchronization operations have a timeout of at least ten minutes', () => {
  assert.ok(SYNCHRONIZATION_TIMEOUT_MS >= 10 * 60 * 1000);
});

