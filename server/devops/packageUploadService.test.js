import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import AdmZip from 'adm-zip';
import {
  extractZipArchive,
  inspectUncompressedSize,
  inspectZipEntries,
  validatePackageManifest,
  PackageUploadError,
} from './packageUploadService.js';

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

test('upload package inspection and extraction do not require system unzip', async () => {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'gestionale-zip-test-'));
  const zipPath = path.join(temporaryRoot, 'package.zip');
  const destination = path.join(temporaryRoot, 'extracted');
  try {
    const zip = new AdmZip();
    zip.addFile('server/server.js', Buffer.from('export default 1;'));
    zip.writeZip(zipPath);
    assert.deepEqual(await inspectZipEntries(zipPath), ['server/server.js']);
    assert.equal(await inspectUncompressedSize(zipPath), Buffer.byteLength('export default 1;'));
    await extractZipArchive(zipPath, destination);
    assert.equal(await readFile(path.join(destination, 'server', 'server.js'), 'utf8'), 'export default 1;');
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});
