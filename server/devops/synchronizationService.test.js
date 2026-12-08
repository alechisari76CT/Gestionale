import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SYNCHRONIZATION_TIMEOUT_MS,
  SYNCHRONIZATION_TYPES,
  ensureSynchronizationJobAfterRestore,
  isSynchronizationLocalRequest,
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

test('synchronization runs can start only from a local backend host', () => {
  assert.equal(isSynchronizationLocalRequest('127.0.0.1:3001'), true);
  assert.equal(isSynchronizationLocalRequest('localhost:3001'), true);
  assert.equal(isSynchronizationLocalRequest('[::1]:3001'), true);
  assert.equal(isSynchronizationLocalRequest('partyservice.it'), false);
  assert.equal(isSynchronizationLocalRequest('127.0.0.1.example.com'), false);
});

test('missing synchronization parent is restored before post-switch events', async () => {
  const inserted = [];
  const missingParentDb = {
    async query(sql, params) {
      if (sql.includes('select id,status,type,environment from devops_jobs')) return { rows: [] };
      inserted.push({ sql, params });
      return { rows: [], rowCount: 1 };
    },
  };
  const job = {
    id: '12345678-1234-1234-1234-123456789abc',
    type: 'sync_archives_server_to_pc',
    environment: 'development',
    status: 'running',
    risk_level: 'critical',
    progress_percent: 65,
    current_step: 'archive_restore',
    correlation_id: '22345678-1234-1234-1234-123456789abc',
    preview: { kind: 'archives', direction: 'server-to-pc' },
    result: {},
    error_code: null,
    error_message: null,
    started_at: new Date(),
    completed_at: null,
    created_at: new Date(),
  };
  const result = await ensureSynchronizationJobAfterRestore(job, missingParentDb);
  assert.deepEqual(result, { restored: true, jobId: job.id, status: 'queued' });
  assert.equal(inserted.length, 1);
  assert.match(inserted[0].sql, /insert into devops_jobs/i);
  assert.match(inserted[0].sql, /on conflict \(id\) do nothing/i);
  assert.equal(inserted[0].params[0], job.id);
  assert.equal(inserted[0].params[3], 'queued');
  assert.equal(inserted[0].params[8].originalStatus, 'running');
});

test('existing synchronization parent is not duplicated after restore', async () => {
  let insertAttempted = false;
  const existingParentDb = {
    async query(sql) {
      if (sql.includes('select id,status,type,environment from devops_jobs')) {
        return {
          rows: [{
            id: 'parent-id',
            status: 'running',
            type: 'sync_archives_server_to_pc',
            environment: 'development',
          }],
        };
      }
      insertAttempted = true;
      return { rows: [] };
    },
  };
  const result = await ensureSynchronizationJobAfterRestore({ id: 'parent-id' }, existingParentDb);
  assert.deepEqual(result, {
    restored: false,
    jobId: 'parent-id',
    status: 'running',
    type: 'sync_archives_server_to_pc',
    environment: 'development',
  });
  assert.equal(insertAttempted, false);
});

