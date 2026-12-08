import test from 'node:test';
import assert from 'node:assert/strict';
import { DOWNLOAD_REASONS, BackupDownloadError, validateDownloadReason } from './backupDownloadService.js';

test('download reasons expose the approved whitelist', () => {
  assert.deepEqual(Object.values(DOWNLOAD_REASONS), [
    'Migrazione ambiente locale',
    'Verifica tecnica',
    'Backup esterno',
    'Supporto tecnico',
    'Altro',
  ]);
});

test('download reason rejects arbitrary values', () => {
  assert.equal(validateDownloadReason('technical_verification'), 'technical_verification');
  assert.throws(() => validateDownloadReason('unexpected'), BackupDownloadError);
});
