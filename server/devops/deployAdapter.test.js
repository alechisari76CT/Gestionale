import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulationAdapter, DeployAdapterError } from './deployAdapter.js';

async function simulateCompleteDeploy(adapter) {
  await adapter.verifyRelease('a'.repeat(40));
  const snapshot = await adapter.snapshotCurrent();
  const release = await adapter.prepareRelease('a'.repeat(40), 'job');
  await adapter.installAndTest(release);
  await adapter.validateStaging(release);
  try {
    await adapter.activateRelease(release);
    await adapter.reloadPm2();
    await adapter.healthCheck();
  } catch (error) {
    await adapter.activateRelease(snapshot);
    await adapter.reloadPm2();
    await adapter.healthCheck();
    throw error;
  } finally {
    await adapter.cleanup(release);
    await adapter.cleanup(snapshot);
  }
}

test('deploy simulation completes build, PM2 reload and health check', async () => {
  const adapter = await createSimulationAdapter();
  await simulateCompleteDeploy(adapter);
  assert.deepEqual(adapter.calls, [
    'verifyRelease',
    'snapshotCurrent',
    'prepareRelease',
    'installAndTest',
    'validateStaging',
    'activateRelease',
    'reloadPm2',
    'healthCheck',
    'cleanup',
    'cleanup',
  ]);
});

test('failed health check triggers technical rollback and second health check', async () => {
  const adapter = await createSimulationAdapter({ failHealthCheck: true });
  await assert.rejects(
    simulateCompleteDeploy(adapter),
    (error) => error instanceof DeployAdapterError && error.code === 'DEPLOY_HEALTH_CHECK_FAILED',
  );
  assert.ok(adapter.calls.includes('rollbackRelease'));
  assert.equal(adapter.calls.filter((call) => call === 'reloadPm2').length, 2);
  assert.equal(adapter.calls.filter((call) => call === 'healthCheck').length, 2);
});

test('PM2 failure triggers technical recovery before the first health check', async () => {
  const adapter = await createSimulationAdapter({ failPm2: true });
  await assert.rejects(simulateCompleteDeploy(adapter), (error) => error.code === 'PM2_RELOAD_FAILED');
  assert.ok(adapter.calls.includes('rollbackRelease'));
  assert.equal(adapter.calls.filter((call) => call === 'reloadPm2').length, 2);
});

test('failed recovery health check is distinguishable from normal recovery', async () => {
  const adapter = await createSimulationAdapter({ failHealthCheck: true, failRecoveryHealth: true });
  await assert.rejects(simulateCompleteDeploy(adapter), (error) => error.code === 'DEPLOY_RECOVERY_HEALTH_FAILED');
  assert.ok(adapter.calls.includes('rollbackRelease'));
});
