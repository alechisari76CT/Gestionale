import test from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedPackagePath, normalizePackagePath } from './packageAllowlist.js';

test('publish allowlist admits only application software paths', () => {
  assert.equal(isAllowedPackagePath('src/App.jsx'), true);
  assert.equal(isAllowedPackagePath('server/server.js'), true);
  assert.equal(isAllowedPackagePath('public/logo.png'), true);
  assert.equal(isAllowedPackagePath('scripts/import-production-backup.js'), true);
  assert.equal(isAllowedPackagePath('package-lock.json'), true);
  assert.equal(isAllowedPackagePath('vite.config.js'), true);
});

test('publish allowlist blocks secrets and local runtime data', () => {
  for (const blocked of ['.env', '.git/config', 'node_modules/react/index.js', 'dist/index.html', 'backups/db.dump', 'uploads/file.pdf', '.local/postgres/PG_VERSION', 'server/../../secret']) {
    assert.equal(isAllowedPackagePath(blocked), false, blocked);
  }
  assert.throws(() => normalizePackagePath('../secret'));
  assert.throws(() => normalizePackagePath('/etc/passwd'));
});
