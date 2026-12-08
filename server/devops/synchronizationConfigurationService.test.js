import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import {
  deleteSynchronizationConfiguration,
  initializeSynchronizationConfiguration,
  publicSynchronizationConfiguration,
  resolveSynchronizationConfiguration,
  saveSynchronizationConfiguration,
} from './synchronizationConfigurationService.js';

process.env.GESTIONALE_SYNC_CONFIGURATION_FILE = path.join(
  os.tmpdir(),
  `gestionale-sync-configuration-${process.pid}.enc`,
);
const encryptedPath = () => path.resolve(process.env.GESTIONALE_SYNC_CONFIGURATION_FILE);

test('synchronization configuration is generated, encrypted and recoverable', async () => {
  await deleteSynchronizationConfiguration();
  try {
    const generated = await initializeSynchronizationConfiguration();
    assert.ok(generated.uploadSecret.length >= 32);
    assert.equal(generated.productionUrl, 'http://partyservice.it');
    const encrypted = await readFile(encryptedPath(), 'utf8');
    assert.equal(encrypted.includes(generated.uploadSecret), false);
    const resolved = await resolveSynchronizationConfiguration();
    assert.equal(resolved.uploadSecret, generated.uploadSecret);
    const visible = await publicSynchronizationConfiguration({ reveal: true });
    assert.equal(visible.secret, generated.uploadSecret);
    assert.match(visible.qrDataUrl, /^data:image\/png;base64,/);
  } finally {
    await deleteSynchronizationConfiguration();
  }
});

test('saving and deleting synchronization configuration works', async () => {
  const secret = 'synchronization-secret-0123456789-ABCDEF';
  try {
    await saveSynchronizationConfiguration({
      productionUrl: 'https://partyservice.it',
      uploadSecret: secret,
    });
    const current = await resolveSynchronizationConfiguration();
    assert.equal(current.productionUrl, 'https://partyservice.it');
    assert.equal(current.uploadSecret, secret);
  } finally {
    await deleteSynchronizationConfiguration();
  }
  const missing = await resolveSynchronizationConfiguration();
  assert.equal(missing.uploadSecret, '');
});

