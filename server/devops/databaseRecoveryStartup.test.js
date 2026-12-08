import assert from 'node:assert/strict';
import test from 'node:test';
import { selectRecoveryDatabaseCandidate } from '../db.js';

test('startup recovery requires exactly one valid recovery database', () => {
  assert.equal(
    selectRecoveryDatabaseCandidate(['gestionale_recovery_abc']),
    'gestionale_recovery_abc',
  );
  assert.throws(
    () => selectRecoveryDatabaseCandidate([]),
    /trovate 0 recovery valide/,
  );
  assert.throws(
    () => selectRecoveryDatabaseCandidate([
      'gestionale_recovery_old',
      'gestionale_recovery_new',
    ]),
    /trovate 2 recovery valide/,
  );
});

