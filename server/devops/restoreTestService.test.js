import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REQUIRED_RESTORE_TEST_PREFIX,
  calculateConfidence,
  generateRestoreTestDatabaseName,
  isRestoreTestDatabaseName,
  isManagedRestoreDatabaseNameForValidation,
} from './restoreTestService.js';

test('restore test database names are generated only from prefix and UUID', () => {
  const name = generateRestoreTestDatabaseName(
    'gestionale_restore_test_',
    '12345678-1234-1234-1234-123456789abc',
  );
  assert.equal(name, 'gestionale_restore_test_12345678123412341234123456789abc');
  assert.ok(name.length <= 63);
});

test('restore test rejects unsafe database prefix', () => {
  assert.throws(
    () => generateRestoreTestDatabaseName('unsafe-prefix-', '12345678'),
    (error) => error.code === 'RESTORE_TEST_CONFIG_INVALID',
  );
});

test('restore test accepts only the production-safe hardcoded temporary prefix', () => {
  assert.equal(REQUIRED_RESTORE_TEST_PREFIX, 'gestionale_restore_test_');
  assert.equal(isRestoreTestDatabaseName('gestionale_restore_test_12345678'), true);
  assert.equal(isRestoreTestDatabaseName('gestionale'), false);
  assert.equal(isRestoreTestDatabaseName('gestionale_restore_stage_12345678'), false);
  assert.equal(isRestoreTestDatabaseName('alt_restore_test_12345678'), false);
});

test('managed restore validation allows staging and recovery but not production', () => {
  assert.equal(isManagedRestoreDatabaseNameForValidation('gestionale_restore_stage_12345678'), true);
  assert.equal(isManagedRestoreDatabaseNameForValidation('gestionale_recovery_12345678'), true);
  assert.equal(isManagedRestoreDatabaseNameForValidation('gestionale'), false);
  assert.equal(isManagedRestoreDatabaseNameForValidation('gestionale_restore_test_12345678'), false);
});

test('restore confidence distinguishes pass, warning and failed checks', () => {
  assert.equal(calculateConfidence([{ passed: true, severity: 'error' }]), 'pass');
  assert.equal(calculateConfidence([{ passed: false, severity: 'warning' }]), 'pass_with_warning');
  assert.equal(calculateConfidence([{ passed: false, severity: 'error' }]), 'failed');
});
