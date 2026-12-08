import test from 'node:test';
import assert from 'node:assert/strict';
import { canModifyDuringMaintenance, MaintenanceServiceError, validateMaintenanceReason } from './maintenanceService.js';

test('maintenance blocks normal users but preserves admin and DevOps access', () => {
  assert.equal(canModifyDuringMaintenance({ role: 'user' }, '/api/workspace/clienti'), false);
  assert.equal(canModifyDuringMaintenance({ role: 'admin' }, '/api/workspace/clienti'), true);
  assert.equal(canModifyDuringMaintenance({ role: 'super_admin' }, '/api/workspace/clienti'), true);
  assert.equal(canModifyDuringMaintenance({ role: 'user' }, '/api/devops/status'), true);
});

test('maintenance reason is normalized and validated', () => {
  assert.equal(validateMaintenanceReason('  Aggiornamento programmato  '), 'Aggiornamento programmato');
  assert.throws(() => validateMaintenanceReason('abc'), MaintenanceServiceError);
  assert.throws(() => validateMaintenanceReason('x'.repeat(501)), MaintenanceServiceError);
});
