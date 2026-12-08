import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { lstat, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { config } from '../config.js';
import { pool } from '../db.js';
import { isAllowedPackagePath, normalizePackagePath, PACKAGE_REQUIRED_FILES } from './packageAllowlist.js';
import { createProductionAdapter } from './deployAdapter.js';
import { runSoftwareTransition } from './deployService.js';
import { createPreventiveDeployBackup, writeDevOpsAudit } from './backupService.js';

const execFileAsync = promisify(execFile);
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

export class PackageUploadError extends Error {
  constructor(message, statusCode = 400, code = 'PACKAGE_UPLOAD_ERROR') {
    super(message);
    this.name = 'PackageUploadError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const checksumFile = async (filePath) => {
  const hash = createHash('sha256');
  await pipeline(createReadStream(filePath), hash);
  return hash.digest('hex');
};

export async function validatePackageManifest(manifest, expectedChecksum, expectedSize) {
  if (!manifest || manifest.manifestVersion !== 1 || manifest.packageType !== 'software-local-upload') {
    throw new PackageUploadError('Manifest package non valido.', 422, 'PACKAGE_MANIFEST_INVALID');
  }
  if (manifest.checksumSha256 !== expectedChecksum || Number(manifest.archiveSizeBytes) !== Number(expectedSize)) {
    throw new PackageUploadError('Manifest, dimensione o checksum non coerenti.', 422, 'PACKAGE_MANIFEST_MISMATCH');
  }
  if (!Array.isArray(manifest.files) || manifest.files.length < PACKAGE_REQUIRED_FILES.length || manifest.files.length > 20000) {
    throw new PackageUploadError('Elenco file package non valido.', 422, 'PACKAGE_FILE_LIST_INVALID');
  }
  const files = new Set();
  for (const value of manifest.files) {
    const normalized = normalizePackagePath(value);
    if (!isAllowedPackagePath(normalized) || files.has(normalized)) {
      throw new PackageUploadError('Il manifest contiene file non consentiti.', 422, 'PACKAGE_FILE_FORBIDDEN');
    }
    files.add(normalized);
  }
  for (const required of PACKAGE_REQUIRED_FILES) {
    if (!files.has(required)) throw new PackageUploadError(`Il package deve contenere ${required}.`, 422, 'PACKAGE_REQUIRED_FILE_MISSING');
  }
  return files;
}

export async function requestPackageUploadTicket({ manifest, checksumSha256, sizeBytes, publisherId, publisherName }) {
  if (!config.publishEnabled) throw new PackageUploadError('Upload software disabilitato.', 503, 'PUBLISH_UPLOAD_DISABLED');
  if (Number(sizeBytes) <= 0 || Number(sizeBytes) > config.publishMaxCompressedBytes) {
    throw new PackageUploadError('Dimensione package non consentita.', 413, 'PACKAGE_SIZE_INVALID');
  }
  if (!/^[0-9a-f]{64}$/i.test(checksumSha256)) {
    throw new PackageUploadError('Checksum package non valido.', 422, 'PACKAGE_CHECKSUM_INVALID');
  }
  await validatePackageManifest(manifest, checksumSha256, sizeBytes);
  const token = `${randomUUID()}.${randomUUID()}`;
  const tokenHash = sha256(token);
  const { rows: [ticket] } = await pool.query(
    `insert into devops_upload_tickets
      (token_hash,publisher_id,publisher_name,manifest,expected_checksum,expected_size_bytes,environment,expires_at)
     values ($1,$2,$3,$4,$5,$6,$7,now()+($8||' minutes')::interval)
     returning id,expires_at,environment`,
    [
      tokenHash,
      String(publisherId || ''),
      String(publisherName || 'Amministratore'),
      manifest,
      checksumSha256,
      sizeBytes,
      config.appEnvironment,
      config.publishTicketTtlMinutes,
    ],
  );
  const { rows: [current] } = await pool.query(
    'select version from devops_releases where environment=$1 and is_current limit 1',
    [config.appEnvironment],
  );
  return {
    id: ticket.id,
    token,
    expiresAt: ticket.expires_at,
    serverVersion: current?.version || null,
    environment: ticket.environment,
  };
}

const inspectZipEntries = async (zipPath) => {
  const { stdout } = await execFileAsync('unzip', ['-Z1', zipPath], { timeout: 60000, maxBuffer: 20 * 1024 * 1024 });
  return stdout.split('\n').filter(Boolean).map((entry) => entry.replace(/\/$/, '')).filter(Boolean);
};

const inspectUncompressedSize = async (zipPath) => {
  const { stdout } = await execFileAsync('unzip', ['-l', zipPath], { timeout: 60000, maxBuffer: 20 * 1024 * 1024 });
  const lastLines = stdout.trim().split('\n').slice(-3).join(' ');
  const match = lastLines.match(/\b(\d+)\s+\d+\s+files?\b/);
  if (!match) throw new PackageUploadError('Impossibile verificare la dimensione ZIP.', 422, 'PACKAGE_ZIP_SIZE_INVALID');
  return Number(match[1]);
};

const walkAndRejectSymlinks = async (directory, relative = '') => {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    const rel = path.join(relative, entry.name);
    const info = await lstat(absolute);
    if (info.isSymbolicLink()) throw new PackageUploadError('Symlink non consentiti nel package.', 422, 'PACKAGE_SYMLINK_FORBIDDEN');
    if (entry.isDirectory()) await walkAndRejectSymlinks(absolute, rel);
    else if (!isAllowedPackagePath(rel)) throw new PackageUploadError('File non consentito nel package estratto.', 422, 'PACKAGE_FILE_FORBIDDEN');
  }
};

export async function receiveAndDeployPackage(token, body, dependencies = {}) {
  if (!token || body?.length > config.publishMaxCompressedBytes) {
    throw new PackageUploadError('Package upload non valido.', 413, 'PACKAGE_UPLOAD_INVALID');
  }
  const tokenHash = sha256(token);
  const { rows: [ticket] } = await pool.query(
    `update devops_upload_tickets
     set used_at=now()
     where token_hash=$1 and used_at is null and expires_at>now()
     returning *`,
    [tokenHash],
  );
  if (!ticket) throw new PackageUploadError('Ticket upload non valido, scaduto o già utilizzato.', 403, 'PACKAGE_UPLOAD_TICKET_INVALID');
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'gestionale-upload-'));
  const zipPath = path.join(tempRoot, 'package.zip');
  const staging = path.join(tempRoot, 'staging');
  try {
    const preventiveBackup = dependencies.preventiveBackup
      ? await dependencies.preventiveBackup()
      : ticket.environment === config.appEnvironment
        ? await createPreventiveDeployBackup({
            id: null,
            display_name: ticket.publisher_name || 'Pubblicazione automatica',
            username: ticket.publisher_name || 'automatico',
            role: 'admin',
          })
        : null;
    await writeFile(zipPath, body, { mode: 0o600 });
    if (Number(ticket.expected_size_bytes) !== body.length) {
      throw new PackageUploadError('Dimensione package non coerente.', 422, 'PACKAGE_SIZE_MISMATCH');
    }
    const checksum = await checksumFile(zipPath);
    if (checksum !== ticket.expected_checksum) {
      throw new PackageUploadError('Checksum package non coerente.', 422, 'PACKAGE_CHECKSUM_MISMATCH');
    }
    const entries = await inspectZipEntries(zipPath);
    const allowedFiles = await validatePackageManifest(ticket.manifest, ticket.expected_checksum, ticket.expected_size_bytes);
    for (const entry of entries) {
      const normalized = normalizePackagePath(entry);
      if (normalized !== '.publish-manifest.json' && !isAllowedPackagePath(normalized)) {
        throw new PackageUploadError('ZIP contiene file non consentiti.', 422, 'PACKAGE_FILE_FORBIDDEN');
      }
    }
    const uncompressedSize = await inspectUncompressedSize(zipPath);
    if (uncompressedSize > config.publishMaxUncompressedBytes) {
      throw new PackageUploadError('Package decompresso troppo grande.', 413, 'PACKAGE_UNCOMPRESSED_TOO_LARGE');
    }
    await execFileAsync('unzip', ['-q', zipPath, '-d', staging], { timeout: 120000, maxBuffer: 1024 * 1024 });
    await walkAndRejectSymlinks(staging);
    const extractedFiles = [];
    const collect = async (directory, relative = '') => {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const rel = path.join(relative, entry.name);
        if (entry.isDirectory()) await collect(path.join(directory, entry.name), rel);
        else if (rel !== '.publish-manifest.json') extractedFiles.push(rel.replaceAll('\\', '/'));
      }
    };
    await collect(staging);
    if (extractedFiles.length !== allowedFiles.size || extractedFiles.some((entry) => !allowedFiles.has(entry))) {
      throw new PackageUploadError('Contenuto ZIP diverso dal manifest.', 422, 'PACKAGE_MANIFEST_CONTENT_MISMATCH');
    }
    const manifestFile = JSON.parse(await readFile(path.join(staging, '.publish-manifest.json'), 'utf8'));
    if (manifestFile.version !== ticket.manifest.version
      || manifestFile.fileCount !== ticket.manifest.fileCount
      || JSON.stringify(manifestFile.files) !== JSON.stringify(ticket.manifest.files)) {
      throw new PackageUploadError('Manifest interno non coerente.', 422, 'PACKAGE_INTERNAL_MANIFEST_MISMATCH');
    }
    const publisher = {
      id: null,
      display_name: ticket.publisher_name,
      role: 'admin',
    };
    const { job, release } = await registerUploadedDeployment({
      publisher,
      manifest: ticket.manifest,
      checksum,
      packageSize: body.length,
      archivePath: zipPath,
    });
    const adapterFactory = dependencies.adapterFactory
      ? () => dependencies.adapterFactory(zipPath)
      : () => createProductionAdapter({ uploadedArchivePath: zipPath });
    await runSoftwareTransition(job.id, publisher, adapterFactory);
    const { rows: [completedJob] } = await pool.query(
      'select status,result,error_code,error_message from devops_jobs where id=$1',
      [job.id],
    );
    if (completedJob?.status !== 'succeeded') {
      throw new PackageUploadError(
        completedJob?.error_message || 'Deploy package terminato con rollback automatico.',
        409,
        completedJob?.status === 'rolled_back' ? 'PACKAGE_DEPLOY_ROLLED_BACK' : completedJob?.error_code || 'PACKAGE_DEPLOY_FAILED',
      );
    }
    return {
      jobId: job.id,
      releaseId: release.id,
      version: release.version,
      checksum,
      status: 'completed',
      health: completedJob.result?.healthCheck || null,
      preventiveBackupId: preventiveBackup?.id || null,
    };
  } catch (error) {
    await pool.query(
      `update devops_upload_tickets set used_at=coalesce(used_at,now()) where id=$1`,
      [ticket.id],
    ).catch(() => {});
    await writeDevOpsAudit({
      correlationId: randomUUID(),
      operation: 'deploy.local_upload.failed',
      userId: null,
      status: 'error',
      message: 'Upload o deploy package Mac non riuscito.',
      riskOperation: 'deploy.publish',
      metadata: {
        ticketId: ticket.id,
        publisherId: ticket.publisher_id,
        publisherName: ticket.publisher_name,
        expectedChecksum: ticket.expected_checksum,
        code: error.code || 'PACKAGE_DEPLOY_FAILED',
      },
    }).catch(() => {});
    if (error instanceof PackageUploadError) throw error;
    throw new PackageUploadError(error.message || 'Deploy package Aruba non riuscito.', 500, error.code || 'PACKAGE_DEPLOY_FAILED');
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

async function registerUploadedDeployment({ publisher, manifest, checksum, packageSize, archivePath }) {
  const { rows: [previous] } = await pool.query(
    'select id from devops_releases where environment=$1 and is_current limit 1',
    [config.appEnvironment],
  );
  const commitSha = sha256(`${checksum}:${randomUUID()}`).slice(0, 40);
  const { rows: [release] } = await pool.query(
    `insert into devops_releases
      (environment,version,commit_sha,short_commit,branch,author_name,commit_message,committed_at,artifact_fingerprint,source,is_current,notes)
     values ($1,$2,$3,$4,'local-upload',$5,$6,now(),$7,'local_upload',false,$8)
     returning *`,
    [
      config.appEnvironment,
      manifest.version || 'unknown',
      commitSha,
      checksum.slice(0, 12),
      publisher.display_name,
      `Pubblicazione Mac ${manifest.version || ''}`.trim(),
      checksum,
      `archiveSize=${packageSize}; fileCount=${manifest.fileCount || 0}`,
    ],
  );
  const correlationId = randomUUID();
  const preview = {
    operation: 'deploy_software',
    source: 'local_upload',
    release: { id: release.id, version: release.version, commit: release.commit_sha, shortCommit: release.short_commit },
    previousRelease: previous ? { id: previous.id } : null,
    environment: config.appEnvironment,
    maintenanceRequested: false,
    pm2Process: config.deployPm2Process || 'non configurato',
    dataImpact: 'Nessuna modifica automatica al database o ai dati applicativi.',
    softwareImpact: 'Aggiorna software dal package validato del Mac.',
    availabilityImpact: 'Breve interruzione possibile durante reload PM2.',
    archivePath: Boolean(archivePath),
  };
  const { rows: [job] } = await pool.query(
    `insert into devops_jobs
      (type,environment,release_id,previous_release_id,status,risk_level,user_id,correlation_id,preview,current_step,started_at)
     values ('deploy_software',$1,$2,$3,'running','caution',null,$4,$5,'upload_package',now())
     returning *`,
    [config.appEnvironment, release.id, previous?.id || null, correlationId, preview],
  );
  await pool.query(
    `insert into devops_job_events(job_id,step,level,message,progress_percent)
     values ($1,'upload_package','success','Package validato e deploy avviato.',3)`,
    [job.id],
  );
  await writeDevOpsAudit({
    correlationId,
    operation: 'deploy.local_upload.started',
    userId: null,
    status: 'started',
    message: 'Deploy software da package Mac avviato.',
    riskOperation: 'deploy.publish',
    metadata: {
      jobId: job.id,
      releaseId: release.id,
      source: 'local_upload',
      checksum,
      version: release.version,
      publisherName: publisher.display_name,
    },
  });
  return { job, release };
}
