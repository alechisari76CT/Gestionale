import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePackageManifest, PackageUploadError } from './packageUploadService.js';

const checksum = 'a'.repeat(64);
const validManifest = {
  manifestVersion: 1,
  packageType: 'software-local-upload',
  version: '1.0.0',
  files: ['package.json', 'package-lock.json', 'src/App.jsx', 'server/server.js'],
  checksumSha256: checksum,
  archiveSizeBytes: 100,
};

test('upload manifest validates required files and allowed paths', async () => {
  const files = await validatePackageManifest(validManifest, checksum, 100);
  assert.equal(files.has('package.json'), true);
  assert.equal(files.has('server/server.js'), true);
});

test('upload manifest rejects secrets, duplicate files and checksum mismatch', async () => {
  await assert.rejects(
    validatePackageManifest({ ...validManifest, files: [...validManifest.files, 'server/.env'] }, checksum, 100),
    PackageUploadError,
  );
  await assert.rejects(
    validatePackageManifest({ ...validManifest, files: [...validManifest.files, 'package.json'] }, checksum, 100),
    PackageUploadError,
  );
  await assert.rejects(
    validatePackageManifest(validManifest, 'b'.repeat(64), 100),
    PackageUploadError,
  );
});
