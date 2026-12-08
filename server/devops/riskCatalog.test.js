import test from 'node:test';
import assert from 'node:assert/strict';
import { getAuditRisk, getRiskCatalog, riskLevels } from './riskCatalog.js';

test('risk catalog exposes all approved operation classifications', () => {
  const catalog = getRiskCatalog();
  const expected = {
    'application.update': 'caution',
    'backup.create': 'safe',
    'backup.scheduled': 'safe',
    'backup.verify': 'safe',
    'restore.test': 'safe',
    'backup.download': 'caution',
    'deploy.publish': 'caution',
    'maintenance.mode': 'caution',
    'migration.selective': 'dangerous',
    'rollback.software': 'dangerous',
    'database.restore': 'critical',
    'disaster.recovery': 'critical',
  };
  assert.deepEqual(
    Object.fromEntries(catalog.operations.map((item) => [item.code, item.riskLevel])),
    expected,
  );
});

test('risk catalog entries include UI and authorization metadata', () => {
  for (const operation of getRiskCatalog().operations) {
    assert.ok(operation.title);
    assert.ok(operation.shortDescription);
    assert.ok(operation.longDescription);
    assert.ok(operation.riskLevel);
    assert.ok(operation.riskDescription);
    assert.ok(operation.dataImpact);
    assert.ok(operation.softwareImpact);
    assert.ok(operation.availabilityImpact);
    assert.ok(operation.authorizedRoles.length);
    assert.ok(Array.isArray(operation.prerequisites));
  }
});

test('risk levels are centralized and valid', () => {
  assert.deepEqual(riskLevels.map((item) => item.code), ['safe', 'caution', 'dangerous', 'critical']);
  assert.equal(getAuditRisk('backup.create').riskLevel, 'safe');
  assert.equal(getAuditRisk('backup.download').riskLevel, 'caution');
});
