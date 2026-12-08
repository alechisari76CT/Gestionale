import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  EnvironmentProtectionError,
  PROTECTED_ENVIRONMENT_KEYS,
  environmentFingerprint,
  protectEnvironment,
  restoreProtectedEnvironment,
  verifyProtectedEnvironment,
} from './environmentProtectionService.js';

const environmentText = (overrides = {}) => Object.entries({
  DATABASE_URL: 'postgresql://server/database',
  VITE_API_URL: 'https://partyservice.it',
  CORS_ORIGIN: 'https://partyservice.it',
  JWT_SECRET: 'secret-value',
  ADMIN_USERNAME: 'admin',
  ADMIN_PASSWORD: 'password-value',
  ...overrides,
}).map(([key, value]) => `${key}=${value}`).join('\n');

test('environment protection backs up .env without exposing values', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'gestionale-env-protection-'));
  try {
    await writeFile(path.join(root, '.env'), environmentText());
    const protection = await protectEnvironment(root, 'test-job');
    assert.ok(protection.backupPath.startsWith(path.join(root, '.local', 'environment-backups')));
    assert.equal((await readFile(protection.backupPath, 'utf8')), environmentText());
    const verification = await verifyProtectedEnvironment(protection);
    assert.deepEqual(verification.verifiedKeys, [...PROTECTED_ENVIRONMENT_KEYS]);
    assert.equal(JSON.stringify(protection.fingerprint).includes('password-value'), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('environment protection blocks and restores protected configuration changes', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'gestionale-env-protection-'));
  try {
    const original = environmentText();
    await writeFile(path.join(root, '.env'), original);
    const protection = await protectEnvironment(root, 'test-job');
    await writeFile(path.join(root, '.env'), environmentText({ DATABASE_URL: 'postgresql://wrong/database' }));
    await assert.rejects(
      verifyProtectedEnvironment(protection),
      (error) => error instanceof EnvironmentProtectionError && error.code === 'PRODUCTION_ENVIRONMENT_CHANGED',
    );
    await restoreProtectedEnvironment(protection);
    assert.equal(await readFile(path.join(root, '.env'), 'utf8'), original);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('environment fingerprints never contain protected plaintext values', () => {
  const fingerprint = environmentFingerprint(environmentText());
  const serialized = JSON.stringify(fingerprint);
  assert.match(serialized, /fileChecksumSha256/);
  assert.equal(serialized.includes('secret-value'), false);
  assert.equal(serialized.includes('password-value'), false);
  assert.equal(serialized.includes('postgresql://server/database'), false);
});

