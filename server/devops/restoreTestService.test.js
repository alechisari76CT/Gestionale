import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateConfidence, generateRestoreTestDatabaseName } from './restoreTestService.js';

test('restore test database names are generated only from prefix and UUID', () => {
  const name = generateRestoreTestDatabaseName(
    'gestionale_restore_test_',
    '12345678-1234-1234-1234-123456789abc',
  );
  assert.equal(name, 'gestionale_restore_test_12345678123412341234123456789abc');
  assert.ok(name.length <= 63);
});

test('restore test rejects unsafe database prefix', () => {
  const result = generateRestoreTestDatabaseName('unsafe-prefix-', '12345678');
  assert.equal(result, 'unsafe_prefix_12345678');
});

test('restore confidence distinguishes pass, warning and failed checks', () => {
  assert.equal(calculateConfidence([{ passed: true, severity: 'error' }]), 'pass');
  assert.equal(calculateConfidence([{ passed: false, severity: 'warning' }]), 'pass_with_warning');
  assert.equal(calculateConfidence([{ passed: false, severity: 'error' }]), 'failed');
});
