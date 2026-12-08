import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createGzip, createGunzip } from 'node:zlib';
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, mkdir, rename, rm, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { config } from '../config.js';
import { pool } from '../db.js';
import { getAuditRisk } from './riskCatalog.js';
import {
  commandArguments,
  commandEnvironment,
  resolvePostgresCommand,
} from './postgresTools.js';

let backupInProgress = false;

export class BackupServiceError extends Error {
  constructor(message, statusCode = 500, code = 'BACKUP_ERROR') {
    super(message);
    this.name = 'BackupServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const backupDirectory = () => path.resolve(process.cwd(), config.backupDirectory);
const BACKUP_LOCK_ID = '817246391026';

const DIAGNOSTIC_OUTPUT_LIMIT = 32 * 1024;

const appendDiagnostic = (chunks, chunk) => {
  if (Buffer.concat(chunks).length >= DIAGNOSTIC_OUTPUT_LIMIT) return;
  const remaining = DIAGNOSTIC_OUTPUT_LIMIT - Buffer.concat(chunks).length;
  chunks.push(Buffer.from(chunk).subarray(0, remaining));
};

const safeDiagnostic = (value) => String(value || '')
  .replace(/PGPASSWORD[=\s]+[^\s]+/gi, 'PGPASSWORD=***')
  .replace(/postgres(?:ql)?:\/\/[^:\s/]+:[^@\s]+@/gi, (match) => match.replace(/:[^:@]+@$/, ':***@'))
  .trim();

export const runCommand = (command, args, options = {}) => new Promise((resolve, reject) => {
  const child = spawn(command, args, {
    env: options.env || process.env,
    stdio: [options.inputFile ? 'pipe' : 'ignore', options.stdoutFile ? 'pipe' : 'pipe', 'pipe'],
    windowsHide: true,
  });
  const stderr = [];
  const stdout = [];
  if (!options.stdoutFile) {
    child.stdout.on('data', (chunk) => appendDiagnostic(stdout, chunk));
  }
  child.stderr.on('data', (chunk) => {
    appendDiagnostic(stderr, chunk);
  });
  let outputComplete = Promise.resolve();
  if (options.inputFile) {
    const input = createReadStream(options.inputFile);
    input.once('error', reject);
    child.stdin.once('error', reject);
    input.pipe(child.stdin);
  }
  if (options.stdoutFile) {
    const output = createWriteStream(options.stdoutFile, { flags: 'wx', mode: 0o600 });
    outputComplete = new Promise((resolveOutput, rejectOutput) => {
      output.once('finish', resolveOutput);
      output.once('error', rejectOutput);
    });
    child.stdout.once('error', reject);
    child.stdout.pipe(output);
  }
  child.once('error', reject);
  child.once('close', async (code, signal) => {
    if (code === 0) {
      try {
        await outputComplete;
        resolve({
          command,
          args,
          exitCode: code,
          signal,
          stdout: safeDiagnostic(Buffer.concat(stdout)),
          stderr: safeDiagnostic(Buffer.concat(stderr)),
        });
      } catch (error) {
        error.command = command;
        error.args = args;
        error.exitCode = code;
        error.signal = signal;
        error.stdout = safeDiagnostic(Buffer.concat(stdout));
        error.stderr = safeDiagnostic(Buffer.concat(stderr));
        reject(error);
      }
    }
    else {
      const error = new Error(`Command failed with code ${code ?? signal}.`);
      error.command = command;
      error.args = args;
      error.exitCode = code;
      error.signal = signal;
      error.stdout = safeDiagnostic(Buffer.concat(stdout));
      error.stderr = safeDiagnostic(Buffer.concat(stderr));
      error.stderrLength = Buffer.concat(stderr).length;
      reject(error);
    }
  });
});

const postgresEnvironment = () => {
  let databaseUrl;
  try {
    databaseUrl = new URL(config.databaseUrl);
  } catch {
    throw new BackupServiceError('Connessione PostgreSQL non valida per il backup.', 503, 'DATABASE_CONFIG_INVALID');
  }
  const environment = {
    ...process.env,
    PGHOST: databaseUrl.hostname,
    PGPORT: databaseUrl.port || '5432',
    PGUSER: decodeURIComponent(databaseUrl.username),
    PGPASSWORD: decodeURIComponent(databaseUrl.password),
    PGDATABASE: decodeURIComponent(databaseUrl.pathname.replace(/^\//, '')),
  };
  const sslMode = databaseUrl.searchParams.get('sslmode');
  if (sslMode) environment.PGSSLMODE = sslMode;
  return environment;
};

const postgresCommand = async (tool, { outputFile } = {}) => {
  const { rows: [server] } = await pool.query('show server_version');
  const environment = postgresEnvironment();
  const resolved = await resolvePostgresCommand({
    tool,
    serverVersion: server.server_version,
    toolPath: tool === 'pg_dump' ? config.pgDumpBin : config.pgRestoreBin,
    databaseUrl: config.databaseUrl,
  });
  return {
    command: resolved.command,
    mode: resolved.mode,
    container: resolved.container || null,
    args: commandArguments(resolved, tool, outputFile
      ? ['--format=custom', '--no-owner', '--no-privileges']
      : ['--list']),
    environment: commandEnvironment(resolved, environment),
  };
};

const compressFile = async (sourcePath, destinationPath) => {
  await pipeline(createReadStream(sourcePath), createGzip({ level: 9 }), createWriteStream(destinationPath, { flags: 'wx' }));
};

const decompressFile = async (sourcePath, destinationPath) => {
  await pipeline(createReadStream(sourcePath), createGunzip(), createWriteStream(destinationPath, { flags: 'wx' }));
};

const checksumFile = async (filePath) => {
  const hash = createHash('sha256');
  await pipeline(createReadStream(filePath), hash);
  return hash.digest('hex');
};

const validateCustomArchive = async (filePath) => {
  let dockerArchivePath = null;
  let prepared = null;
  try {
    prepared = await postgresCommand('pg_restore');
    if (prepared.mode === 'docker') {
      dockerArchivePath = `/tmp/gestionale-validate-${randomUUID()}.dump`;
      await runCommand('docker', [
        'cp',
        filePath,
        `${prepared.container}:${dockerArchivePath}`,
      ]);
    }
    await runCommand(
      prepared.command,
      [...prepared.args, prepared.mode === 'docker' ? dockerArchivePath : filePath],
      { env: prepared.environment },
    );
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new BackupServiceError('pg_restore non disponibile sul server.', 503, 'PG_RESTORE_UNAVAILABLE');
    }
    const reason = safeDiagnostic(error.stderr || error.stdout || error.message || 'Errore non disponibile.');
    const diagnosticError = new BackupServiceError(
      `Validazione archivio PostgreSQL fallita: ${reason}`,
      422,
      'ARCHIVE_INVALID',
    );
    diagnosticError.command = error.command || null;
    diagnosticError.args = error.args || null;
    diagnosticError.exitCode = error.exitCode ?? null;
    diagnosticError.signal = error.signal || null;
    diagnosticError.stdout = error.stdout || '';
    diagnosticError.stderr = error.stderr || '';
    console.error('Validazione archivio PostgreSQL fallita.', {
      command: diagnosticError.command,
      args: diagnosticError.args,
      exitCode: diagnosticError.exitCode,
      signal: diagnosticError.signal,
      stdout: diagnosticError.stdout,
      stderr: diagnosticError.stderr,
    });
    throw diagnosticError;
  } finally {
    if (dockerArchivePath && prepared?.container) {
      await runCommand('docker', [
        'exec',
        prepared.container,
        'rm',
        '-f',
        dockerArchivePath,
      ]).catch(() => {});
    }
  }
};

const publicBackup = (row) => ({
  id: row.id,
  fileName: row.file_name,
  environment: row.environment,
  databaseName: row.database_name,
  backupType: row.backup_type,
  format: row.format,
  compression: row.compression,
  sizeBytes: row.size_bytes === null ? null : Number(row.size_bytes),
  checksumSha256: row.checksum_sha256,
  integrityStatus: row.integrity_status,
  integrityCheckedAt: row.integrity_checked_at,
  restoreTestStatus: row.restore_test_status || 'not_tested',
  restoreTestedAt: row.restore_tested_at,
  restoreConfidence: row.restore_confidence,
  lastRestoreTestId: row.last_restore_test_id,
  isProtected: row.is_protected,
  status: row.status,
  errorMessage: row.error_message,
  createdBy: row.created_by_name || null,
  createdAt: row.created_at,
  completedAt: row.completed_at,
});

const backupSelect = `
  select b.*, coalesce(u.display_name,u.username) as created_by_name
  from devops_backups b
  left join users u on u.id=b.created_by`;

export const writeDevOpsAudit = async ({ correlationId, operation, backupId = null, userId = null, status, message, metadata = {}, riskOperation = null, db = pool }) => {
  const fallbackRiskOperation = operation.startsWith('backup.verify')
    ? 'backup.verify'
    : operation.startsWith('backup.manual') || operation.startsWith('backup.pre_restore') || operation.startsWith('backup.create')
      ? 'backup.create'
      : operation.startsWith('backup.scheduled') || operation.startsWith('backup.scheduler') || operation.startsWith('backup.retention')
        ? 'backup.scheduled'
        : operation.startsWith('versioning.')
          ? 'panel.versioning'
          : operation;
  const risk = getAuditRisk(riskOperation || fallbackRiskOperation);
  await db.query(
    `insert into devops_operation_logs
      (operation,backup_id,user_id,status,message,risk_level,risk_description,metadata,correlation_id,completed_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      operation,
      backupId,
      userId,
      status,
      message,
      risk.riskLevel,
      risk.riskDescription,
      metadata,
      correlationId,
      status === 'started' ? null : new Date(),
    ],
  );
};

export async function listBackups() {
  const { rows } = await pool.query(`${backupSelect} order by b.created_at desc, b.id desc`);
  return rows.map(publicBackup);
}

export async function createDatabaseBackup({ user = null, backupType = 'manual' } = {}) {
  if (!['manual', 'scheduled', 'pre_deploy', 'pre_restore', 'pre_rollback'].includes(backupType)) {
    throw new BackupServiceError('Tipo backup non supportato in questa fase.', 400, 'BACKUP_TYPE_NOT_SUPPORTED');
  }
  if (backupInProgress) {
    throw new BackupServiceError('È già in corso un backup database.', 409, 'BACKUP_IN_PROGRESS');
  }
  backupInProgress = true;
  let lockClient;
  try {
    lockClient = await pool.connect();
    const { rows: [lock] } = await lockClient.query(
      'select pg_try_advisory_lock($1::bigint) as acquired',
      [BACKUP_LOCK_ID],
    );
    if (!lock?.acquired) {
      throw new BackupServiceError('È già in corso un backup database su un’altra istanza.', 409, 'BACKUP_IN_PROGRESS');
    }
  } catch (error) {
    lockClient?.release();
    backupInProgress = false;
    throw error;
  }
  const backupId = randomUUID();
  const correlationId = randomUUID();
  const createdTimestamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const fileName = `gestionale-${createdTimestamp}-${backupId.slice(0, 8)}.dump.gz`;
  const directory = backupDirectory();
  const finalPath = path.join(directory, fileName);
  const temporaryDumpPath = path.join(directory, `.${fileName.slice(0, -3)}.${randomUUID()}.tmp`);
  const temporaryGzipPath = `${temporaryDumpPath}.gz`;
  let databaseName = 'unknown';

  try {
    const { rows: [database] } = await pool.query('select current_database() as name');
    databaseName = database.name;
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await pool.query(
      `insert into devops_backups
        (id,file_name,storage_path,environment,database_name,backup_type,is_protected,status,created_by)
       values ($1,$2,$3,$4,$5,$6,false,'running',$7)`,
      [backupId, fileName, finalPath, config.appEnvironment, databaseName, backupType, user?.id || null],
    );
    await writeDevOpsAudit({
      correlationId,
      operation: `backup.${backupType}.started`,
      backupId,
      userId: user?.id || null,
      status: 'started',
      message: 'Creazione backup avviata.',
      metadata: { backupType },
    });

    try {
      const prepared = await postgresCommand('pg_dump', { outputFile: temporaryDumpPath });
      await runCommand(prepared.command, prepared.args, {
        env: prepared.environment,
        stdoutFile: temporaryDumpPath,
      });
    } catch (error) {
      if (error.code === 'ENOENT') {
        throw new BackupServiceError('pg_dump non disponibile sul server.', 503, 'PG_DUMP_UNAVAILABLE');
      }
      throw new BackupServiceError('Impossibile creare il backup PostgreSQL.', 500, 'PG_DUMP_FAILED');
    }

    await validateCustomArchive(temporaryDumpPath);
    await compressFile(temporaryDumpPath, temporaryGzipPath);
    const fileStats = await stat(temporaryGzipPath);
    const checksumSha256 = await checksumFile(temporaryGzipPath);
    await chmod(temporaryGzipPath, 0o600);
    await rename(temporaryGzipPath, finalPath);
    await unlink(temporaryDumpPath);

    const { rows: [backup] } = await pool.query(
      `update devops_backups set
        size_bytes=$2,
        checksum_sha256=$3,
        integrity_status='valid',
        integrity_checked_at=now(),
        status='completed',
        completed_at=now()
       where id=$1 returning *`,
      [backupId, fileStats.size, checksumSha256],
    );
    await writeDevOpsAudit({
      correlationId,
      operation: `backup.${backupType}.success`,
      backupId,
      userId: user?.id || null,
      status: 'success',
      message: 'Backup creato e verificato.',
      metadata: { backupType, sizeBytes: Number(fileStats.size), checksumSha256 },
    });
    return publicBackup({
      ...backup,
      created_by_name: user ? user.display_name || user.username : 'Sistema automatico',
    });
  } catch (error) {
    await Promise.all([
      rm(temporaryDumpPath, { force: true }),
      rm(temporaryGzipPath, { force: true }),
    ]);
    const normalizedError = error instanceof BackupServiceError
      ? error
      : new BackupServiceError('Creazione backup non riuscita.', 500, 'BACKUP_FAILED');
    await pool.query(
      `update devops_backups
       set status='failed', integrity_status='error', error_message=$2, completed_at=now()
       where id=$1`,
      [backupId, normalizedError.message],
    ).catch(() => {});
    await writeDevOpsAudit({
      correlationId,
      operation: `backup.${backupType}.error`,
      backupId,
      userId: user?.id || null,
      status: 'error',
      message: normalizedError.message,
      metadata: {
        backupType,
        code: normalizedError.code,
        command: normalizedError.command || null,
        exitCode: normalizedError.exitCode ?? null,
        signal: normalizedError.signal || null,
        stdout: normalizedError.stdout || '',
        stderr: normalizedError.stderr || '',
      },
    }).catch(() => {});
    throw normalizedError;
  } finally {
    await lockClient.query('select pg_advisory_unlock($1::bigint)', [BACKUP_LOCK_ID]).catch(() => {});
    lockClient.release();
    backupInProgress = false;
  }
}

export async function createManualBackup(user) {
  return createDatabaseBackup({ user, backupType: 'manual' });
}

export async function createPreventiveDeployBackup(user) {
  return createDatabaseBackup({ user, backupType: 'pre_deploy' });
}

export async function createPreventiveRestoreBackup(user) {
  return createDatabaseBackup({ user, backupType: 'pre_restore' });
}

export async function verifyBackup(id, user) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    throw new BackupServiceError('Identificativo backup non valido.', 400, 'BACKUP_ID_INVALID');
  }
  const { rows: [backup] } = await pool.query(`${backupSelect} where b.id=$1`, [id]);
  if (!backup) throw new BackupServiceError('Backup non trovato.', 404, 'BACKUP_NOT_FOUND');
  const correlationId = randomUUID();
  const temporaryDumpPath = path.join(
    backupDirectory(),
    `.verify-${id}-${randomUUID()}.dump`,
  );
  await writeDevOpsAudit({
    correlationId,
    operation: 'backup.verify',
    backupId: id,
    userId: user.id,
    status: 'started',
    message: 'Verifica integrità avviata.',
  });

  try {
    const fileStats = await stat(backup.storage_path);
    if (!backup.size_bytes || Number(fileStats.size) !== Number(backup.size_bytes)) {
      throw new BackupServiceError('Dimensione backup non coerente.', 422, 'BACKUP_SIZE_MISMATCH');
    }
    const checksumSha256 = await checksumFile(backup.storage_path);
    if (!backup.checksum_sha256 || checksumSha256 !== backup.checksum_sha256) {
      throw new BackupServiceError('Checksum SHA256 non coerente.', 422, 'BACKUP_CHECKSUM_MISMATCH');
    }
    await decompressFile(backup.storage_path, temporaryDumpPath);
    await validateCustomArchive(temporaryDumpPath);
    await pool.query(
      `update devops_backups
       set integrity_status='valid', integrity_checked_at=now(), error_message=null
       where id=$1`,
      [id],
    );
    await writeDevOpsAudit({
      correlationId,
      operation: 'backup.verify',
      backupId: id,
      userId: user.id,
      status: 'success',
      message: 'Integrità backup verificata.',
      metadata: { checksumSha256 },
    });
  } catch (error) {
    const integrityStatus = error?.code === 'ENOENT' ? 'missing'
      : error instanceof BackupServiceError
        && ['BACKUP_SIZE_MISMATCH', 'BACKUP_CHECKSUM_MISMATCH', 'ARCHIVE_INVALID'].includes(error.code)
        ? 'invalid'
        : 'error';
    const normalizedError = error instanceof BackupServiceError
      ? error
      : new BackupServiceError('Verifica integrità non riuscita.', 500, 'BACKUP_VERIFY_FAILED');
    await pool.query(
      `update devops_backups
       set integrity_status=$2, integrity_checked_at=now(), error_message=$3
       where id=$1`,
      [id, integrityStatus, normalizedError.message],
    );
    await writeDevOpsAudit({
      correlationId,
      operation: 'backup.verify',
      backupId: id,
      userId: user.id,
      status: 'error',
      message: normalizedError.message,
      metadata: {
        code: normalizedError.code,
        integrityStatus,
        command: normalizedError.command || null,
        exitCode: normalizedError.exitCode ?? null,
        signal: normalizedError.signal || null,
        stdout: normalizedError.stdout || '',
        stderr: normalizedError.stderr || '',
      },
    }).catch(() => {});
    throw normalizedError;
  } finally {
    await rm(temporaryDumpPath, { force: true });
  }

  const { rows: [verified] } = await pool.query(`${backupSelect} where b.id=$1`, [id]);
  return publicBackup(verified);
}
