import assert from 'node:assert/strict';
import test from 'node:test';
import {
  APPLICATION_UPDATE_COMMANDS,
  APPLICATION_UPDATE_PROCESS,
  APPLICATION_UPDATE_TIMEOUT_MS,
  APPLICATION_UPDATE_WORKSPACE,
  isGestionaleOnline,
} from './applicationUpdateService.js';

test('application update uses only the approved hardcoded command sequence', () => {
  assert.equal(APPLICATION_UPDATE_WORKSPACE, '/opt/gestionale');
  assert.equal(APPLICATION_UPDATE_PROCESS, 'gestionale');
  assert.ok(APPLICATION_UPDATE_TIMEOUT_MS >= 10 * 60 * 1000);
  assert.deepEqual(
    APPLICATION_UPDATE_COMMANDS.map(({ label }) => label),
    [
      'git fetch origin',
      'git pull origin main',
      'npm install',
      'npm run build',
      'pm2 restart gestionale',
      'pm2 status',
    ],
  );
});

test('pm2 status must prove gestionale is online', () => {
  assert.equal(isGestionaleOnline('│ 0 │ gestionale │ fork │ 123 │ online │ 0% │'), true);
  assert.equal(isGestionaleOnline('│ 0 │ gestionale │ fork │ 123 │ stopped │ 0% │'), false);
  assert.equal(isGestionaleOnline('│ 1 │ altro │ fork │ 456 │ online │ 0% │'), false);
});

