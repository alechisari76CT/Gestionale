import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, lstat, mkdtemp, mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import http from 'node:http';
import https from 'node:https';
import { config } from '../config.js';
import { isAllowedPackagePath, packageRootEntries, PACKAGE_REQUIRED_FILES } from './packageAllowlist.js';
import { resolveSynchronizationConfiguration } from './synchronizationConfigurationService.js';

const execFileAsync = promisify(execFile);
const previews = new Map();
const PREVIEW_TTL_MS = 15 * 60 * 1000;

export class LocalPublishError extends Error {
  constructor(message, statusCode = 500, code = 'LOCAL_PUBLISH_ERROR') {
    super(message);
    this.name = 'LocalPublishError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const checksumFile = async (filePath) => {
  const hash = createHash('sha256');
  await pipeline(createReadStream(filePath), hash);
  return hash.digest('hex');
};

export const validatePublishWorkspace = async () => {
  const workspace = path.resolve(process.cwd());
  for (const required of PACKAGE_REQUIRED_FILES) {
    try {
      const file = await lstat(path.join(workspace, required));
      if (!file.isFile() || file.isSymbolicLink()) throw new Error();
    } catch {
      throw new LocalPublishError(`Workspace non valido: manca ${required}.`, 503, 'PUBLISH_WORKSPACE_INVALID');
    }
  }
  return workspace;
};

const walkAllowed = async (root, relative, files = []) => {
  const absolute = path.join(root, relative);
  const info = await lstat(absolute);
  if (info.isSymbolicLink()) throw new LocalPublishError('Symlink non consentiti nel package.', 422, 'PUBLISH_SYMLINK_FORBIDDEN');
  if (info.isDirectory()) {
    for (const child of await readdir(absolute)) await walkAllowed(root, path.join(relative, child), files);
  } else if (isAllowedPackagePath(relative)) {
    files.push({ relative, size: info.size });
  }
  return files;
};

export const createSoftwarePackage = async () => {
  const workspace = await validatePublishWorkspace();
  const entries = await readdir(workspace, { withFileTypes: true });
  const allowedRoots = packageRootEntries(entries);
  if (entries.some((entry) => entry.isSymbolicLink() && isAllowedPackagePath(entry.name))) {
    throw new LocalPublishError('Symlink non consentiti nel package.', 422, 'PUBLISH_SYMLINK_FORBIDDEN');
  }
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'gestionale-publish-'));
  const staging = path.join(temporaryRoot, 'package');
  await mkdir(staging, { recursive: true });
  const files = [];
  for (const rootEntry of allowedRoots) {
    await cp(path.join(workspace, rootEntry), path.join(staging, rootEntry), {
      recursive: true,
      force: true,
      filter: async (source) => {
        const info = await lstat(source);
        if (info.isSymbolicLink()) throw new LocalPublishError('Symlink non consentiti nel package.', 422, 'PUBLISH_SYMLINK_FORBIDDEN');
        const relative = path.relative(workspace, source).replaceAll('\\', '/');
        return isAllowedPackagePath(relative);
      },
    });
    await walkAllowed(staging, rootEntry, files);
  }
  const packageJson = JSON.parse(await readFile(path.join(staging, 'package.json'), 'utf8'));
  const manifest = {
    manifestVersion: 1,
    packageType: 'software-local-upload',
    version: String(packageJson.version || 'unknown'),
    createdAt: new Date().toISOString(),
    allowedPaths: allowedRoots,
    files: files.map((file) => file.relative).sort(),
    fileCount: files.length,
  };
  await import('node:fs/promises').then(({ writeFile }) => writeFile(
    path.join(staging, '.publish-manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    { mode: 0o600 },
  ));
  const zipPath = path.join(temporaryRoot, `gestion-${randomUUID().slice(0, 8)}.zip`);
  try {
    await execFileAsync('zip', ['-q', '-r', zipPath, '.'], { cwd: staging, timeout: 120000, windowsHide: true });
  } catch (error) {
    await rm(temporaryRoot, { recursive: true, force: true });
    if (error.code === 'ENOENT') throw new LocalPublishError('Comando zip non disponibile sul Mac.', 503, 'PUBLISH_ZIP_UNAVAILABLE');
    throw new LocalPublishError('Creazione package software non riuscita.', 500, 'PUBLISH_ZIP_FAILED');
  }
  const fileStats = await stat(zipPath);
  if (fileStats.size > config.publishMaxCompressedBytes) {
    await rm(temporaryRoot, { recursive: true, force: true });
    throw new LocalPublishError('Package software troppo grande.', 413, 'PUBLISH_PACKAGE_TOO_LARGE');
  }
  manifest.archiveSizeBytes = fileStats.size;
  manifest.checksumSha256 = await checksumFile(zipPath);
  return { temporaryRoot, staging, zipPath, manifest, fileCount: files.length, sizeBytes: fileStats.size };
};

const uploadRequest = async (url, options, onResponse) => {
  const target = new URL(url);
  const transport = target.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const request = transport.request({
      hostname: target.hostname,
      port: target.port,
      path: `${target.pathname}${target.search}`,
      method: options.method || 'POST',
      headers: options.headers || {},
      timeout: options.timeout || 900000,
    }, (response) => onResponse(response, resolve, reject));
    request.once('error', reject);
    if (options.body) request.end(options.body);
    else options.stream?.pipe(request);
  });
};

const remoteRequest = async (path, body, { user } = {}) => {
  const remote = await resolveSynchronizationConfiguration();
  if (!remote.productionUrl || !remote.uploadSecret) {
    throw new LocalPublishError('Pubblicazione Aruba non configurata.', 503, 'PUBLISH_REMOTE_UNCONFIGURED');
  }
  const payload = JSON.stringify({
    ...body,
    publisherId: user.id,
    publisherName: user.display_name || user.username,
  });
  return uploadRequest(`${remote.productionUrl.replace(/\/$/, '')}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload),
      'X-DevOps-Upload-Secret': remote.uploadSecret,
    },
    body: payload,
  }, (response, resolve, reject) => {
    const chunks = [];
    response.on('data', (chunk) => chunks.push(chunk));
    response.on('end', () => {
      const data = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      if (response.statusCode >= 400) return reject(new LocalPublishError(data.message || 'Richiesta Aruba fallita.', response.statusCode, data.code || 'PUBLISH_REMOTE_FAILED'));
      resolve(data);
    });
  });
};

export async function previewLocalPublish(user, { onProgress = null } = {}) {
  if (['production', 'prod'].includes(config.appEnvironment)) {
    throw new LocalPublishError('La pubblicazione Mac → Aruba deve essere avviata dal gestionale locale.', 409, 'PUBLISH_LOCAL_ONLY');
  }
  if (!config.publishEnabled) throw new LocalPublishError('Pubblicazione software disabilitata.', 503, 'PUBLISH_DISABLED');
  await onProgress?.('tests', 'Esecuzione test locali.', 25);
  await execFileAsync('npm', ['test'], { cwd: process.cwd(), timeout: 300000, windowsHide: true });
  await onProgress?.('build', 'Avvio build locale.', 40);
  await execFileAsync('npm', ['run', 'build'], { cwd: process.cwd(), timeout: 300000, windowsHide: true });
  await onProgress?.('package', 'Creazione package software verificato.', 50);
  const prepared = await createSoftwarePackage();
  try {
    await onProgress?.('authentication', 'Verifica autenticazione Aruba.', 55);
    const ticket = await remoteRequest('/api/devops/upload-ticket', {
      manifest: prepared.manifest,
      checksumSha256: prepared.manifest.checksumSha256,
      sizeBytes: prepared.sizeBytes,
    }, { user });
    const previewId = randomUUID();
    previews.set(previewId, {
      ...prepared,
      userId: user.id,
      ticket,
      expiresAt: Date.now() + PREVIEW_TTL_MS,
    });
    setTimeout(() => {
      const stale = previews.get(previewId);
      if (stale) {
        previews.delete(previewId);
        rm(stale.temporaryRoot, { recursive: true, force: true }).catch(() => {});
      }
    }, PREVIEW_TTL_MS).unref();
    return {
      previewId,
      localVersion: prepared.manifest.version,
      serverVersion: ticket.serverVersion || null,
      sizeBytes: prepared.sizeBytes,
      fileCount: prepared.fileCount,
      checksumSha256: prepared.manifest.checksumSha256,
      changes: prepared.manifest.files,
      expiresAt: new Date(Date.now() + PREVIEW_TTL_MS).toISOString(),
    };
  } catch (error) {
    await rm(prepared.temporaryRoot, { recursive: true, force: true });
    throw error;
  }
}

export async function publishLocalSoftware(user, previewId, confirmation) {
  if (confirmation !== 'PUBBLICA SOFTWARE') {
    throw new LocalPublishError('Conferma pubblicazione non valida.', 422, 'PUBLISH_CONFIRMATION_INVALID');
  }
  const prepared = previews.get(previewId);
  if (!prepared || prepared.userId !== user.id || prepared.expiresAt < Date.now()) {
    throw new LocalPublishError('Anteprima pubblicazione non valida o scaduta.', 409, 'PUBLISH_PREVIEW_INVALID');
  }
  previews.delete(previewId);
  const remote = await resolveSynchronizationConfiguration();
  if (!remote.productionUrl || !remote.uploadSecret) {
    await rm(prepared.temporaryRoot, { recursive: true, force: true });
    throw new LocalPublishError('Pubblicazione Aruba non configurata.', 503, 'PUBLISH_REMOTE_UNCONFIGURED');
  }
  try {
    const upload = await uploadRequest(
      `${remote.productionUrl.replace(/\/$/, '')}/api/devops/upload-package`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/zip',
          'Content-Length': String(prepared.sizeBytes),
          'X-DevOps-Upload-Secret': remote.uploadSecret,
          'X-DevOps-Upload-Token': prepared.ticket.token,
        },
        timeout: 900000,
        stream: createReadStream(prepared.zipPath),
      },
      (response, resolve, reject) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          const data = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          if (response.statusCode >= 400) return reject(new LocalPublishError(data.message || 'Upload Aruba fallito.', response.statusCode, data.code || 'PUBLISH_UPLOAD_FAILED'));
          resolve(data);
        });
      },
    );
    return upload;
  } finally {
    await rm(prepared.temporaryRoot, { recursive: true, force: true });
  }
}

export async function cleanupLocalPublishPreviews() {
  const entries = [...previews.values()];
  previews.clear();
  await Promise.all(entries.map((entry) => rm(entry.temporaryRoot, { recursive: true, force: true })));
}
