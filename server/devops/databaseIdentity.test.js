import assert from 'node:assert/strict';
import test from 'node:test';
import {
  APPLICATION_DATABASE_NAME,
  SYSTEM_DATABASE_NAMES,
  applicationDatabaseUrl,
} from '../db.js';
import { databaseName } from './databaseRestoreAdapter.js';

const databaseUrl = (name) =>
  `postgresql://gestionale:secret@127.0.0.1:5432/${name}?sslmode=disable`;

test('application database identity always resolves to gestionale', () => {
  assert.deepEqual([...SYSTEM_DATABASE_NAMES], ['postgres', 'template0', 'template1']);
  for (const protectedName of SYSTEM_DATABASE_NAMES) {
    const resolved = new URL(applicationDatabaseUrl(databaseUrl(protectedName)));
    assert.equal(resolved.pathname, `/${APPLICATION_DATABASE_NAME}`);
    assert.equal(databaseName(databaseUrl(protectedName)), APPLICATION_DATABASE_NAME);
  }
  assert.equal(databaseName(databaseUrl('gestionale')), APPLICATION_DATABASE_NAME);
});

test('canonical application database preserves connection parameters', () => {
  const resolved = new URL(applicationDatabaseUrl(databaseUrl('postgres')));
  assert.equal(resolved.protocol, 'postgresql:');
  assert.equal(resolved.username, 'gestionale');
  assert.equal(resolved.password, 'secret');
  assert.equal(resolved.hostname, '127.0.0.1');
  assert.equal(resolved.port, '5432');
  assert.equal(resolved.searchParams.get('sslmode'), 'disable');
});
