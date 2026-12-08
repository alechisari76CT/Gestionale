import test from 'node:test';
import assert from 'node:assert/strict';
import { canExecuteRollback, RollbackServiceError } from './rollbackService.js';

test('only super_admin can execute rollback software', () => {
  assert.equal(canExecuteRollback('super_admin'), true);
  assert.equal(canExecuteRollback('admin'), false);
  assert.equal(canExecuteRollback('user'), false);
});

test('rollback service errors preserve API status and code', () => {
  const error = new RollbackServiceError('Denied', 403, 'SUPER_ADMIN_REQUIRED');
  assert.equal(error.statusCode, 403);
  assert.equal(error.code, 'SUPER_ADMIN_REQUIRED');
});
