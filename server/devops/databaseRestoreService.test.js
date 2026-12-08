import test from 'node:test';
import assert from 'node:assert/strict';
import { isRestoreBackupEligible } from './databaseRestoreService.js';
import {
  createRestoreSimulationAdapter,
  databaseName,
  isManagedRestoreDatabaseName,
  terminateManagedDatabaseBackends,
} from './databaseRestoreAdapter.js';
import { config } from '../config.js';

const eligible = {
  status: 'completed',
  integrity_status: 'valid',
  restore_test_status: 'passed',
  restore_confidence: 'pass',
};

test('restore backup requires completed, valid, passed test and accepted confidence', () => {
  assert.equal(isRestoreBackupEligible(eligible), true);
  assert.equal(isRestoreBackupEligible({ ...eligible, restore_confidence: 'pass_with_warning' }), true);
  assert.equal(isRestoreBackupEligible({ ...eligible, status: 'running' }), false);
  assert.equal(isRestoreBackupEligible({ ...eligible, integrity_status: 'invalid' }), false);
  assert.equal(isRestoreBackupEligible({ ...eligible, restore_test_status: 'not_tested' }), false);
  assert.equal(isRestoreBackupEligible({ ...eligible, restore_confidence: 'failed' }), false);
});

test('database restore simulation performs stage, validation, switch and health', async () => {
  const adapter = await createRestoreSimulationAdapter();
  const stage = await adapter.prepareStage();
  await adapter.validateStage(stage.stageName);
  await adapter.switchDatabase(stage.stageName);
  await adapter.healthCheck();
  assert.deepEqual(adapter.calls, ['prepareStage', 'validateStage', 'switchDatabase', 'healthCheck']);
});

test('database restore simulation recovers from health failure', async () => {
  const adapter = await createRestoreSimulationAdapter({ failHealth: true });
  const stage = await adapter.prepareStage();
  await adapter.switchDatabase(stage.stageName);
  await assert.rejects(adapter.healthCheck());
  const recovery = await adapter.prepareRecovery();
  await adapter.switchToRecovery(recovery.recoveryStage);
  await adapter.healthCheck();
  assert.ok(adapter.calls.includes('prepareRecovery'));
  assert.ok(adapter.calls.includes('switchToRecovery'));
  assert.equal(adapter.calls.filter((call) => call === 'healthCheck').length, 2);
});

test('database restore simulation exposes partial switch for auto recovery', async () => {
  const adapter = await createRestoreSimulationAdapter({ failSwitch: true });
  const stage = await adapter.prepareStage();
  await assert.rejects(
    adapter.switchDatabase(stage.stageName),
    (error) => error.switchCompleted === true && error.code === 'RESTORE_SWITCH_FAILED',
  );
});

test('managed database names never authorize arbitrary or production database names', () => {
  assert.equal(isManagedRestoreDatabaseName('gestionale_restore_stage_abc'), true);
  assert.equal(isManagedRestoreDatabaseName('gestionale_recovery_abc'), true);
  assert.equal(isManagedRestoreDatabaseName('postgres'), false);
  assert.equal(isManagedRestoreDatabaseName('gestionale'), false);
  assert.equal(isManagedRestoreDatabaseName('../postgres'), false);
});

test('managed backend termination never targets the configured production database', async () => {
  await assert.rejects(
    terminateManagedDatabaseBackends(
      { query: async () => ({ rows: [] }) },
      'gestionale',
      { productionDatabase: 'gestionale' },
    ),
    (error) => error.code === 'RESTORE_TERMINATE_PRODUCTION_FORBIDDEN',
  );
});

test('database catalog URL resolves to gestionale for application restore', () => {
  const original = config.databaseUrl;
  try {
    config.databaseUrl = 'postgresql://gestionale:gestionale@127.0.0.1:5432/postgres';
    assert.equal(databaseName(), 'gestionale');
  } finally {
    config.databaseUrl = original;
  }
});

