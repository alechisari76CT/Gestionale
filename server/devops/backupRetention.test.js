import test from 'node:test';
import assert from 'node:assert/strict';
import { isoWeekKey, selectRetention } from './backupRetention.js';
import { calculateNextRun } from './backupScheduler.js';

const backup = (id, createdAt, extra = {}) => ({
  id,
  created_at: createdAt,
  backup_type: 'scheduled',
  status: 'completed',
  is_protected: false,
  ...extra,
});

test('retention keeps the latest configured daily backups', () => {
  const backups = Array.from({ length: 10 }, (_, index) => backup(
    `daily-${index}`,
    `2026-01-${String(index + 1).padStart(2, '0')}T02:00:00.000Z`,
  ));
  const result = selectRetention(backups, {
    dailyRetention: 3,
    weeklyRetention: 0,
    monthlyRetention: 0,
  });
  assert.deepEqual([...result.keepIds].sort(), ['daily-7', 'daily-8', 'daily-9']);
  assert.equal(result.expired.length, 7);
});

test('retention protects scheduled backups and ignores manual backups', () => {
  const result = selectRetention([
    backup('protected', '2025-01-01T02:00:00.000Z', { is_protected: true }),
    backup('manual', '2025-01-02T02:00:00.000Z', { backup_type: 'manual' }),
    backup('current', '2026-01-10T02:00:00.000Z'),
  ], { dailyRetention: 1, weeklyRetention: 0, monthlyRetention: 0 });
  assert.equal(result.keepIds.has('protected'), true);
  assert.equal(result.keepIds.has('current'), true);
  assert.equal(result.keepIds.has('manual'), false);
  assert.equal(result.expired.some((item) => item.id === 'manual'), false);
});

test('weekly and monthly buckets preserve representative older backups', () => {
  const backups = [
    backup('jan', '2026-01-05T02:00:00.000Z'),
    backup('feb', '2026-02-05T02:00:00.000Z'),
    backup('mar-1', '2026-03-02T02:00:00.000Z'),
    backup('mar-2', '2026-03-09T02:00:00.000Z'),
    backup('mar-3', '2026-03-16T02:00:00.000Z'),
  ];
  const result = selectRetention(backups, {
    dailyRetention: 0,
    weeklyRetention: 3,
    monthlyRetention: 3,
  });
  assert.equal(result.keepIds.has('jan'), true);
  assert.equal(result.keepIds.has('feb'), true);
  assert.equal(result.keepIds.has('mar-1'), true);
  assert.equal(result.keepIds.has('mar-2'), true);
  assert.equal(result.keepIds.has('mar-3'), true);
});

test('ISO week key handles year boundaries', () => {
  assert.equal(isoWeekKey(new Date('2021-01-01T12:00:00.000Z')), '2020-W53');
});

test('next run uses configured timezone and advances after the scheduled time', () => {
  const before = calculateNextRun(new Date('2026-06-10T23:30:00.000Z'), '02:00', 'Europe/Rome');
  const after = calculateNextRun(new Date('2026-06-11T00:30:00.000Z'), '02:00', 'Europe/Rome');
  assert.equal(before.toISOString(), '2026-06-11T00:00:00.000Z');
  assert.equal(after.toISOString(), '2026-06-12T00:00:00.000Z');
});
