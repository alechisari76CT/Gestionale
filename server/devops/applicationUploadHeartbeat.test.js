import assert from 'node:assert/strict';
import test from 'node:test';
import {
  APPLICATION_UPLOAD_HEARTBEAT_MS,
  touchApplicationUploadHeartbeat,
  withApplicationUploadHeartbeat,
} from './applicationUploadHeartbeat.js';

class FakeTimers {
  now = 0;
  nextId = 1;
  tasks = [];

  setTimeout = (callback, delay) => {
    const task = { id: this.nextId, at: this.now + delay, callback };
    this.nextId += 1;
    this.tasks.push(task);
    return task.id;
  };

  clearTimeout = (id) => {
    this.tasks = this.tasks.filter((task) => task.id !== id);
  };

  async advance(milliseconds) {
    const target = this.now + milliseconds;
    while (true) {
      const next = this.tasks
        .filter((task) => task.at <= target)
        .sort((left, right) => left.at - right.at)[0];
      if (!next) break;
      this.tasks = this.tasks.filter((task) => task.id !== next.id);
      this.now = next.at;
      await next.callback();
    }
    this.now = target;
  }
}

const controlledUpload = () => {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

const heartbeatOptions = (timers, calls) => ({
  db: {
    async query(sql, params) {
      calls.push({ sql, params });
      return { rows: [{ id: params[0] }], rowCount: 1 };
    },
  },
  setTimeoutFn: timers.setTimeout,
  clearTimeoutFn: timers.clearTimeout,
  onError: () => {},
});

test('upload below 30 seconds completes without a heartbeat timeout update', async () => {
  const timers = new FakeTimers();
  const calls = [];
  const upload = controlledUpload();
  const pending = withApplicationUploadHeartbeat(
    'job-id',
    () => upload.promise,
    heartbeatOptions(timers, calls),
  );
  await timers.advance(20_000);
  upload.resolve('completed');
  assert.equal(await pending, 'completed');
  assert.equal(calls.length, 2);
});

test('upload above 30 seconds keeps the application upload job fresh', async () => {
  const timers = new FakeTimers();
  const calls = [];
  const upload = controlledUpload();
  const pending = withApplicationUploadHeartbeat(
    'job-id',
    () => upload.promise,
    heartbeatOptions(timers, calls),
  );
  await timers.advance(31_000);
  assert.equal(calls.length, 3);
  upload.resolve('completed');
  await pending;
});

test('upload above 70 seconds continues heartbeats until completion', async () => {
  const timers = new FakeTimers();
  const calls = [];
  const upload = controlledUpload();
  const pending = withApplicationUploadHeartbeat(
    'job-id',
    () => upload.promise,
    heartbeatOptions(timers, calls),
  );
  await timers.advance(71_000);
  assert.equal(calls.length, 7);
  upload.resolve('completed');
  await pending;
  await timers.advance(20_000);
  assert.equal(calls.length, 7);
});

test('upload failure stops the heartbeat and preserves the original error', async () => {
  const timers = new FakeTimers();
  const calls = [];
  const upload = controlledUpload();
  const failure = new Error('remote upload failed');
  const pending = withApplicationUploadHeartbeat(
    'job-id',
    () => upload.promise,
    heartbeatOptions(timers, calls),
  );
  await timers.advance(31_000);
  upload.reject(failure);
  await assert.rejects(pending, /remote upload failed/);
  const count = calls.length;
  await timers.advance(20_000);
  assert.equal(calls.length, count);
});

test('upload cancellation stops the heartbeat', async () => {
  const timers = new FakeTimers();
  const calls = [];
  const upload = controlledUpload();
  const pending = withApplicationUploadHeartbeat(
    'job-id',
    () => upload.promise,
    heartbeatOptions(timers, calls),
  );
  await timers.advance(APPLICATION_UPLOAD_HEARTBEAT_MS);
  const cancellation = new Error('upload cancelled');
  cancellation.name = 'AbortError';
  upload.reject(cancellation);
  await assert.rejects(pending, (error) => error.name === 'AbortError');
  const count = calls.length;
  await timers.advance(APPLICATION_UPLOAD_HEARTBEAT_MS * 3);
  assert.equal(calls.length, count);
});

test('heartbeat update is restricted to running application PC to Server jobs', async () => {
  let captured;
  await touchApplicationUploadHeartbeat('job-id', {
    async query(sql, params) {
      captured = { sql, params };
      return { rows: [], rowCount: 0 };
    },
  });
  assert.match(captured.sql, /type='sync_application_pc_to_server'/);
  assert.match(captured.sql, /status in \('running','rolling_back'\)/);
  assert.doesNotMatch(captured.sql, /set status/i);
  assert.deepEqual(captured.params, ['job-id', 'application_upload']);
});
