import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SYNCHRONIZATION_TIMEOUT_MS,
  SYNCHRONIZATION_TYPES,
  ensureSynchronizationJobAfterRestore,
  isSynchronizationLocalRequest,
  isSynchronizationJobStale,
  claimSynchronizationJob,
  shouldDeferSynchronizationClaim,
} from './synchronizationService.js';

test('synchronization exposes exactly four approved directions', () => {
  assert.deepEqual(SYNCHRONIZATION_TYPES, {
    'application:pc-to-server': 'sync_application_pc_to_server',
    'application:server-to-pc': 'sync_application_server_to_pc',
    'archives:pc-to-server': 'sync_archives_pc_to_server',
    'archives:server-to-pc': 'sync_archives_server_to_pc',
  });
  assert.equal(shouldDeferSynchronizationClaim('sync_archives_pc_to_server'), true);
  assert.equal(shouldDeferSynchronizationClaim('sync_archives_server_to_pc'), false);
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

test('running synchronization becomes stale after its update timeout', () => {
  const now = Date.now();
  assert.equal(isSynchronizationJobStale(
    { status: 'running', updated_at: new Date(now - 20 * 60 * 1000).toISOString() },
    now,
  ), true);
  assert.equal(isSynchronizationJobStale(
    { status: 'running', updated_at: new Date(now - 19 * 60 * 1000).toISOString(), result: { workerPid: 12345 } },
    now,
    { workerAlive: () => true },
  ), false);
});

test('startup recovery considers any queued or running synchronization orphaned', () => {
  const now = Date.now();
  assert.equal(isSynchronizationJobStale(
    { status: 'running', updated_at: new Date(now).toISOString() },
    now,
    { startup: true },
  ), true);
  assert.equal(isSynchronizationJobStale(
    { status: 'queued', updated_at: new Date(now).toISOString() },
    now,
    { startup: true },
  ), true);
});

test('running synchronization with a missing or dead worker is stale before timeout', () => {
  const now = Date.now();
  const recent = new Date(now - 31_000).toISOString();
  assert.equal(isSynchronizationJobStale(
    { status: 'running', updated_at: recent, result: {} },
    now,
  ), true);
  assert.equal(isSynchronizationJobStale(
    { status: 'running', updated_at: recent, result: { workerPid: 12345 } },
    now,
    { workerAlive: () => false },
  ), true);
  assert.equal(isSynchronizationJobStale(
    { status: 'running', updated_at: recent, result: { workerPid: 12345 } },
    now,
    { workerAlive: () => true },
  ), false);
});

test('missing synchronization parent is restored before post-switch events', async () => {
  const inserted = [];
  const missingParentDb = {
    async query(sql, params) {
      if (sql.includes('where id=$1 or correlation_id=$2')) return { rows: [] };
      if (sql.includes("status in ('running','rolling_back')")) {
        return {
          rows: [{
            id: 'restore-active',
            type: 'restore_database',
            environment: job.environment,
            status: 'running',
            correlation_id: 'restore-correlation',
          }],
        };
      }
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
  assert.equal(result.restored, true);
  assert.equal(result.jobId, job.id);
  assert.equal(result.status, 'queued');
  assert.equal(result.candidate.software, job.type);
  assert.equal(result.candidate.environment, job.environment);
  assert.equal(result.candidate.active, false);
  assert.equal(result.activeJobs[0].type, 'restore_database');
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
      if (sql.includes('where id=$1 or correlation_id=$2')) {
        return {
          rows: [{
            id: 'parent-id',
            status: 'running',
            type: 'sync_archives_server_to_pc',
            environment: 'development',
          }],
        };
      }
      if (sql.includes("status in ('running','rolling_back')")) return { rows: [] };
      insertAttempted = true;
      return { rows: [] };
    },
  };
  const result = await ensureSynchronizationJobAfterRestore({ id: 'parent-id' }, existingParentDb);
  assert.equal(result.restored, false);
  assert.equal(result.jobId, 'parent-id');
  assert.equal(result.status, 'running');
  assert.equal(result.type, 'sync_archives_server_to_pc');
  assert.equal(result.environment, 'development');
  assert.equal(insertAttempted, false);
});

test('parent reconstruction handles concurrent insert without unique violation', async () => {
  let phase = 0;
  const db = {
    async query(sql) {
      if (sql.includes("status in ('running','rolling_back')")) return { rows: [] };
      if (sql.includes('where id=$1 or correlation_id=$2')) {
        phase += 1;
        return phase === 1
          ? { rows: [] }
          : {
              rows: [{
                id: 'same-job',
                status: 'queued',
                type: 'sync_archives_server_to_pc',
                environment: 'development',
                correlation_id: 'same-correlation',
              }],
            };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  const result = await ensureSynchronizationJobAfterRestore({
    id: 'same-job',
    correlation_id: 'same-correlation',
    type: 'sync_archives_server_to_pc',
    environment: 'development',
    status: 'running',
    risk_level: 'critical',
    progress_percent: 65,
  }, db);
  assert.equal(result.restored, false);
  assert.equal(result.jobId, 'same-job');
  assert.equal(result.status, 'queued');
  assert.equal(result.existingJob.id, 'same-job');
});

test('claim refuses to start when another active job owns the environment', async () => {
  const activeJob = {
    id: 'active-job',
    type: 'sync_archives_pc_to_server',
    environment: 'development',
    status: 'running',
    correlation_id: 'active-correlation',
  };
  const queuedJob = {
    id: 'queued-job',
    type: 'sync_archives_pc_to_server',
    environment: 'development',
    status: 'queued',
    correlation_id: 'queued-correlation',
  };
  const fakeDb = {
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('select id,type,environment,status,correlation_id')
            && sql.includes('for update')) return { rows: [queuedJob] };
          if (sql.includes("status in ('running','rolling_back')")) return { rows: [activeJob] };
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  await assert.rejects(
    claimSynchronizationJob('queued-job', fakeDb),
    (error) => error.code === 'SYNC_ACTIVE_JOB_CONFLICT' && error.activeJobs[0].id === activeJob.id,
  );
});

