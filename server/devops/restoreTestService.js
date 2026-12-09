import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { createGunzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import pg from 'pg';
import { config } from '../config.js';
import { applicationDatabaseUrl, pool } from '../db.js';
import { writeDevOpsAudit } from './backupService.js';
import {
  commandArguments,
  commandEnvironment,
  resolvePostgresCommand,
} from './postgresTools.js';

const { Pool } = pg;
const RESTORE_TEST_LOCK_ID = '817246391028';
const REQUIRED_TABLES = ['users', 'workspace_data', 'configurable_product_families', 'configurable_orders'];

export class RestoreTestServiceError extends Error {
  constructor(message, statusCode = 500, code = 'RESTORE_TEST_ERROR') {
    super(message);
    this.name = 'RestoreTestServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const generateRestoreTestDatabaseName = (prefix, id) => {
  const compactId = String(id).replace(/[^a-z0-9]/gi, '').toLowerCase();
  const normalizedPrefix = String(prefix).replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
  if (normalizedPrefix !== REQUIRED_RESTORE_TEST_PREFIX) {
    throw new RestoreTestServiceError(
      'Prefisso database test non autorizzato.',
      503,
      'RESTORE_TEST_CONFIG_INVALID',
    );
  }
  const name = `${normalizedPrefix}${compactId}`;
  if (!normalizedPrefix || name.length > 63) throw new RestoreTestServiceError('Prefisso database test non valido.', 503, 'RESTORE_TEST_CONFIG_INVALID');
  return name;
};

export const REQUIRED_RESTORE_TEST_PREFIX = 'gestionale_restore_test_';
const configuredRestoreTestPrefix = () =>
  String(config.restoreTestDatabasePrefix).replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
const productionDatabaseName = () =>
  new URL(applicationDatabaseUrl()).pathname.replace(/^\//, '');

export const isRestoreTestDatabaseName = (name) =>
  /^[a-z0-9_]+$/.test(name)
  && configuredRestoreTestPrefix() === REQUIRED_RESTORE_TEST_PREFIX
  && String(name).startsWith(REQUIRED_RESTORE_TEST_PREFIX)
  && name !== productionDatabaseName();

const quoteIdentifier = (name) => {
  if (!isRestoreTestDatabaseName(name)) throw new RestoreTestServiceError('Database test non valido.', 500, 'RESTORE_TEST_DATABASE_INVALID');
  return `"${name.replaceAll('"', '""')}"`;
};

export const postgresDetails = (databaseName) => {
  const url = new URL(config.databaseUrl);
  url.pathname = `/${databaseName}`;
  const environment = {
    ...process.env,
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: databaseName,
  };
  if (url.searchParams.get('sslmode')) environment.PGSSLMODE = url.searchParams.get('sslmode');
  return { connectionString: url.toString(), environment };
};

const assertRestoreTestDatabaseName = (databaseName) => {
  if (!isRestoreTestDatabaseName(databaseName)) {
    throw new RestoreTestServiceError(
      `Database temporaneo non autorizzato: ${databaseName || 'vuoto'}.`,
      500,
      'RESTORE_TEST_DATABASE_INVALID',
    );
  }
};

export const checksumFile = async (filePath) => {
  const hash = createHash('sha256');
  await pipeline(createReadStream(filePath), hash);
  return hash.digest('hex');
};

const DIAGNOSTIC_OUTPUT_LIMIT = 32 * 1024;
const sanitizeDiagnostic = (value) => String(value || '')
  .replace(/PGPASSWORD[=\s]+[^\s]+/gi, 'PGPASSWORD=***')
  .replace(/postgres(?:ql)?:\/\/[^:\s/]+:[^@\s]+@/gi, (match) => match.replace(/:[^:@]+@$/, ':***@'))
  .trim();
const appendDiagnostic = (chunks, chunk) => {
  if (Buffer.concat(chunks).length >= DIAGNOSTIC_OUTPUT_LIMIT) return;
  const remaining = DIAGNOSTIC_OUTPUT_LIMIT - Buffer.concat(chunks).length;
  chunks.push(Buffer.from(chunk).subarray(0, remaining));
};

const runDockerCommand = (args, environment) => new Promise((resolve, reject) => {
  const child = spawn('docker', args, {
    env: environment,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const stdout = [];
  const stderr = [];
  child.stdout.on('data', (chunk) => appendDiagnostic(stdout, chunk));
  child.stderr.on('data', (chunk) => appendDiagnostic(stderr, chunk));
  child.once('error', reject);
  child.once('close', (code, signal) => {
    const diagnostics = {
      command: 'docker',
      args,
      exitCode: code,
      signal: signal || null,
      stdout: sanitizeDiagnostic(Buffer.concat(stdout)),
      stderr: sanitizeDiagnostic(Buffer.concat(stderr)),
    };
    if (code === 0) resolve(diagnostics);
    else {
      const error = new Error(diagnostics.stderr || diagnostics.stdout || `Docker command failed with code ${code ?? signal}.`);
      Object.assign(error, diagnostics);
      reject(error);
    }
  });
});

const executeRestore = (resolved, args, environment, databaseName) => new Promise((resolve, reject) => {
  const child = spawn(resolved.command, args, {
    env: environment,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const stdout = [];
  const stderr = [];
  const timeout = setTimeout(() => child.kill('SIGTERM'), config.restoreTestTimeoutMs);
  child.stdout.on('data', (chunk) => appendDiagnostic(stdout, chunk));
  child.stderr.on('data', (chunk) => appendDiagnostic(stderr, chunk));
  child.once('error', (error) => {
    clearTimeout(timeout);
    reject(error.code === 'ENOENT'
      ? new RestoreTestServiceError('pg_restore non disponibile sul server.', 503, 'PG_RESTORE_UNAVAILABLE')
      : error);
  });
  child.once('close', (code, signal) => {
    clearTimeout(timeout);
    const diagnostics = {
      command: resolved.command,
      args,
      container: resolved.container || null,
      databaseName,
      exitCode: code,
      signal: signal || null,
      stdout: sanitizeDiagnostic(Buffer.concat(stdout)),
      stderr: sanitizeDiagnostic(Buffer.concat(stderr)),
    };
    if (code === 0) resolve(diagnostics);
    else {
      const reason = diagnostics.stderr || diagnostics.stdout || `Exit code ${code ?? signal}.`;
      const error = new RestoreTestServiceError(
        signal === 'SIGTERM'
          ? `Test Restore terminato per timeout. Database ${databaseName}.`
          : `Ripristino database ${databaseName} fallito: ${reason}`,
        422,
        signal === 'SIGTERM' ? 'RESTORE_TEST_TIMEOUT' : 'RESTORE_TEST_RESTORE_FAILED',
      );
      Object.assign(error, diagnostics);
      console.error('Ripristino archivio temporaneo fallito.', diagnostics);
      reject(error);
    }
  });
});

export const restoreCommand = async (archivePath, databaseName, { databaseType = 'test' } = {}) => {
  if (databaseType === 'test') {
    assertRestoreTestDatabaseName(databaseName);
  } else if (databaseType === 'managed') {
    const prefix = String(config.restoreDatabasePrefix).replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
    if (!/^[a-z0-9_]+$/.test(databaseName)
      || !prefix
      || !databaseName.startsWith(prefix)
      || databaseName === productionDatabaseName()) {
      throw new RestoreTestServiceError(
        `Database staging non autorizzato: ${databaseName || 'vuoto'}.`,
        500,
        'RESTORE_TEST_DATABASE_INVALID',
      );
    }
  } else {
    throw new RestoreTestServiceError('Tipo database restore non autorizzato.', 500, 'RESTORE_TEST_DATABASE_TYPE_INVALID');
  }
  const { environment } = postgresDetails(databaseName);
  const { rows: [server] } = await pool.query('show server_version');
  const resolved = await resolvePostgresCommand({
    tool: 'pg_restore',
    serverVersion: server.server_version,
    toolPath: config.pgRestoreBin,
    databaseUrl: config.databaseUrl,
  });
  const containerArchivePath = resolved.mode === 'docker'
    ? `/tmp/gestionale-restore-${randomUUID()}.dump`
    : archivePath;
  const commandEnvironmentResolved = commandEnvironment(resolved, environment);
  const args = commandArguments(resolved, 'pg_restore', [
    '--clean',
    '--if-exists',
    '--no-owner',
    '--no-privileges',
    '--exit-on-error',
    `--dbname=${databaseName}`,
    containerArchivePath,
  ]);
  try {
    if (resolved.mode === 'docker') {
      await runDockerCommand(
        ['cp', archivePath, `${resolved.container}:${containerArchivePath}`],
        process.env,
      );
    }
    return await executeRestore(resolved, args, commandEnvironmentResolved, databaseName);
  } finally {
    if (resolved.mode === 'docker') {
      await runDockerCommand(
        ['exec', resolved.container, 'rm', '-f', containerArchivePath],
        process.env,
      ).catch(() => {});
    }
  }
};

const publicRestoreTest = (row) => ({
  id: row.id,
  backupId: row.backup_id,
  status: row.status,
  riskLevel: row.risk_level,
  confidence: row.confidence,
  checks: row.checks || [],
  tablesCount: row.tables_count,
  databaseSizeBytes: row.database_size_bytes === null ? null : Number(row.database_size_bytes),
  message: row.message,
  cleanupCompleted: row.cleanup_completed,
  durationMs: row.duration_ms === null ? null : Number(row.duration_ms),
  startedBy: row.started_by_name || null,
  createdAt: row.created_at,
  startedAt: row.started_at,
  completedAt: row.completed_at,
  cleanupCompletedAt: row.cleanup_completed_at,
});

const restoreTestSelect = `
  select t.*,coalesce(u.display_name,u.username) as started_by_name
  from devops_restore_tests t
  left join users u on u.id=t.started_by`;

export const calculateConfidence = (checks) => {
  if (checks.some((check) => !check.passed && check.severity === 'error')) return 'failed';
  if (checks.some((check) => !check.passed && check.severity === 'warning')) return 'pass_with_warning';
  return 'pass';
};

export const isManagedRestoreDatabaseNameForValidation = (databaseName) => {
  const stagePrefix = String(config.restoreDatabasePrefix).replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
  const recoveryPrefix = String(config.restoreRecoveryPrefix).replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
  return /^[a-z0-9_]+$/.test(databaseName)
    && (databaseName.startsWith(stagePrefix) || databaseName.startsWith(recoveryPrefix))
    && databaseName !== productionDatabaseName();
};

const assertManagedRestoreDatabaseName = (databaseName) => {
  if (!isManagedRestoreDatabaseNameForValidation(databaseName)) {
    throw new RestoreTestServiceError(
      `Database staging non autorizzato: ${databaseName || 'vuoto'}.`,
      500,
      'RESTORE_TEST_DATABASE_INVALID',
    );
  }
};

export const verifyRestoredDatabase = async (databaseName, { databaseType = 'test' } = {}) => {
  if (databaseType === 'test') assertRestoreTestDatabaseName(databaseName);
  else if (databaseType === 'managed') assertManagedRestoreDatabaseName(databaseName);
  else throw new RestoreTestServiceError('Tipo database verifica non autorizzato.', 500, 'RESTORE_TEST_DATABASE_TYPE_INVALID');
  const testPool = new Pool({ connectionString: postgresDetails(databaseName).connectionString, max: 2 });
  try {
    const { rows: tables } = await testPool.query(
      `select tablename from pg_tables where schemaname='public' order by tablename`,
    );
    const tableNames = new Set(tables.map((row) => row.tablename));
    const { rows: [size] } = await testPool.query('select pg_database_size(current_database())::bigint value');
    const { rows: foreignKeyRows } = await testPool.query(
      `select conname, conrelid::regclass::text as table_name
       from pg_constraint
       where contype='f' and convalidated=false
       order by conname`,
    );
    const checks = [
      {
        code: 'required_schema',
        label: 'Schema applicativo obbligatorio',
        passed: REQUIRED_TABLES.every((table) => tableNames.has(table)),
        severity: 'error',
      },
      {
        code: 'devops_schema',
        label: 'Schema DevOps presente',
        passed: ['devops_backups', 'devops_operation_logs'].every((table) => tableNames.has(table)),
        severity: 'warning',
      },
      {
        code: 'foreign_keys',
        label: 'Vincoli referenziali validi',
        passed: foreignKeyRows.length === 0,
        severity: 'error',
        detail: foreignKeyRows.length ? `${foreignKeyRows.length} constraint non validati` : null,
      },
      {
        code: 'smoke_users',
        label: 'Query applicative eseguibili',
        passed: await testPool.query('select count(*)::int value from users').then(() => true).catch(() => false),
        severity: 'error',
      },
    ];
    return {
      checks,
      tablesCount: tableNames.size,
      databaseSizeBytes: Number(size.value || 0),
      confidence: calculateConfidence(checks),
    };
  } finally {
    await testPool.end();
  }
};

export const cleanupTemporaryDatabase = async (testId, databaseName) => {
  assertRestoreTestDatabaseName(databaseName);
  if (databaseName === productionDatabaseName()) {
    throw new RestoreTestServiceError('Cleanup del database produzione vietato.', 500, 'RESTORE_TEST_PRODUCTION_DATABASE_PROTECTED');
  }
  await pool.query('update devops_restore_tests set cleanup_started_at=coalesce(cleanup_started_at,now()) where id=$1', [testId]);
  const { rows: connections } = await pool.query(
    `select pid,datname,application_name
     from pg_stat_activity
     where datname=$1
       and datname<>current_database()
       and datname<>$2
       and pid<>pg_backend_pid()`,
    [databaseName, productionDatabaseName()],
  );
  console.error('Restore test database connections.', {
    database: databaseName,
    productionDatabase: productionDatabaseName(),
    connections: connections.map(({ pid, datname, application_name: applicationName }) => ({
      pid,
      database: datname,
      application: applicationName || null,
    })),
  });
  await pool.query(
    `select pg_terminate_backend(pid)
     from pg_stat_activity
     where datname=$1
       and datname<>current_database()
       and datname<>$2
       and pid<>pg_backend_pid()`,
    [databaseName, productionDatabaseName()],
  );
  if (databaseName === productionDatabaseName()) {
    throw new RestoreTestServiceError('Terminazione del database produzione vietata.', 500, 'RESTORE_TEST_PRODUCTION_DATABASE_PROTECTED');
  }
  await pool.query(`drop database if exists ${quoteIdentifier(databaseName)}`);
  await pool.query(
    `update devops_restore_tests
     set cleanup_completed=true,cleanup_completed_at=now()
     where id=$1`,
    [testId],
  );
};

export async function cleanupOrphanedRestoreTests() {
  const { rows } = await pool.query(
    `select id,backup_id,temporary_database_name
     from devops_restore_tests
     where cleanup_completed=false and created_at < now()-interval '2 minutes'`,
  );
  for (const row of rows) {
    try {
      await cleanupTemporaryDatabase(row.id, row.temporary_database_name);
      await pool.query(
        `update devops_restore_tests
         set status='failed',confidence='failed',message=coalesce(message,'Test interrotto durante il riavvio.'),completed_at=coalesce(completed_at,now())
         where id=$1`,
        [row.id],
      );
      await pool.query(
        `update devops_backups
         set restore_test_status='failed',restore_tested_at=now(),restore_confidence='failed'
         where id=$1`,
        [row.backup_id],
      );
    } catch (error) {
      console.error('Cleanup database Test Restore non riuscito.', error.message);
    }
  }
}

export async function listRestoreTests(backupId) {
  if (!/^[0-9a-f-]{36}$/i.test(backupId)) {
    throw new RestoreTestServiceError('Identificativo backup non valido.', 400, 'BACKUP_ID_INVALID');
  }
  const { rows } = await pool.query(
    `${restoreTestSelect}
     where t.backup_id=$1
     order by t.created_at desc`,
    [backupId],
  );
  return rows.map(publicRestoreTest);
}

export async function getRestoreTest(testId) {
  if (!/^[0-9a-f-]{36}$/i.test(testId)) {
    throw new RestoreTestServiceError('Identificativo Test Restore non valido.', 400, 'RESTORE_TEST_ID_INVALID');
  }
  const { rows: [row] } = await pool.query(`${restoreTestSelect} where t.id=$1`, [testId]);
  if (!row) throw new RestoreTestServiceError('Test Restore non trovato.', 404, 'RESTORE_TEST_NOT_FOUND');
  return publicRestoreTest(row);
}

export async function startRestoreTest(backupId, user) {
  if (!/^[0-9a-f-]{36}$/i.test(backupId)) {
    throw new RestoreTestServiceError('Identificativo backup non valido.', 400, 'BACKUP_ID_INVALID');
  }
  const { rows: [backup] } = await pool.query('select * from devops_backups where id=$1', [backupId]);
  if (!backup) throw new RestoreTestServiceError('Backup non trovato.', 404, 'BACKUP_NOT_FOUND');
  if (backup.status !== 'completed' || backup.integrity_status !== 'valid') {
    throw new RestoreTestServiceError('Il backup deve essere completato e integro.', 409, 'BACKUP_NOT_READY');
  }

  const lockClient = await pool.connect();
  const { rows: [lock] } = await lockClient.query('select pg_try_advisory_lock($1::bigint) acquired', [RESTORE_TEST_LOCK_ID]);
  if (!lock?.acquired) {
    lockClient.release();
    throw new RestoreTestServiceError('È già in corso un altro Test Restore.', 409, 'RESTORE_TEST_IN_PROGRESS');
  }

  const testId = randomUUID();
  const correlationId = randomUUID();
  const databaseName = generateRestoreTestDatabaseName(config.restoreTestDatabasePrefix, testId);
  assertRestoreTestDatabaseName(databaseName);
  const tempDirectory = path.resolve(process.cwd(), config.backupDirectory, '.restore-tests');
  const dumpPath = path.join(tempDirectory, `${testId}.dump`);
  const startedAt = Date.now();
  let checks = [];
  let confidence = 'failed';
  let status = 'failed';
  let message = 'Test Restore non riuscito.';
  let cleanupCompleted = false;

  try {
    const { rows: [test] } = await pool.query(
      `insert into devops_restore_tests
        (id,backup_id,environment,temporary_database_name,status,risk_level,started_by,started_at,correlation_id)
       values ($1,$2,$3,$4,'running','safe',$5,now(),$6)
       returning *`,
      [testId, backupId, config.appEnvironment, databaseName, user.id, correlationId],
    );
    await pool.query(
      `update devops_backups
       set restore_test_status='running',last_restore_test_id=$2
       where id=$1`,
      [backupId, testId],
    );
    await writeDevOpsAudit({
      correlationId,
      operation: 'restore_test.started',
      backupId,
      userId: user.id,
      status: 'started',
      message: 'Test Restore avviato in database temporaneo.',
      riskOperation: 'restore.test',
      metadata: { restoreTestId: testId, environment: config.appEnvironment },
    });
    await mkdir(tempDirectory, { recursive: true, mode: 0o700 });
    const fileStats = await stat(backup.storage_path);
    if (Number(fileStats.size) !== Number(backup.size_bytes)) {
      throw new RestoreTestServiceError('Dimensione backup non coerente.', 422, 'BACKUP_SIZE_MISMATCH');
    }
    const checksum = await checksumFile(backup.storage_path);
    if (checksum !== backup.checksum_sha256) {
      throw new RestoreTestServiceError('Checksum backup non coerente.', 422, 'BACKUP_CHECKSUM_MISMATCH');
    }
    checks.push({ code: 'backup_integrity', label: 'Checksum backup', passed: true, severity: 'error' });
    await pipeline(createReadStream(backup.storage_path), createGunzip(), createWriteStream(dumpPath, { flags: 'wx' }));
    checks.push({ code: 'gzip_integrity', label: 'Compressione gzip', passed: true, severity: 'error' });
    await pool.query(`create database ${quoteIdentifier(databaseName)}`);
    await restoreCommand(dumpPath, databaseName);
    const restored = await verifyRestoredDatabase(databaseName);
    checks.push(...restored.checks);
    confidence = restored.confidence;
    status = confidence === 'failed' ? 'failed' : 'passed';
    message = confidence === 'pass'
      ? 'Test Restore completato senza anomalie.'
      : confidence === 'pass_with_warning'
        ? 'Test Restore completato con avvisi.'
        : 'Il backup non soddisfa tutti i controlli obbligatori.';
    await pool.query(
      `update devops_restore_tests
       set checks=$2,tables_count=$3,database_size_bytes=$4,confidence=$5,status=$6,
           message=$7,completed_at=now(),duration_ms=$8
       where id=$1`,
      [testId, JSON.stringify(checks), restored.tablesCount, restored.databaseSizeBytes, confidence, status, message, Date.now() - startedAt],
    );
    await writeDevOpsAudit({
      correlationId,
      operation: 'restore_test.completed',
      backupId,
      userId: user.id,
      status: status === 'passed' ? 'success' : 'error',
      message,
      riskOperation: 'restore.test',
      metadata: { restoreTestId: testId, confidence, checks: checks.map((check) => check.code) },
    });
    return publicRestoreTest({ ...test, checks, confidence, status, message });
  } catch (error) {
    confidence = 'failed';
    status = 'failed';
    message = error instanceof RestoreTestServiceError ? error.message : 'Test Restore non riuscito.';
    if (!checks.some((check) => check.code === 'backup_integrity')) {
      checks.push({ code: 'backup_integrity', label: 'Checksum backup', passed: false, severity: 'error' });
    }
    await pool.query(
      `update devops_restore_tests
       set checks=$2,confidence='failed',status='failed',message=$3,completed_at=now(),duration_ms=$4
       where id=$1`,
      [testId, JSON.stringify(checks), message, Date.now() - startedAt],
    ).catch(() => {});
    await writeDevOpsAudit({
      correlationId,
      operation: 'restore_test.error',
      backupId,
      userId: user.id,
      status: 'error',
      message,
      riskOperation: 'restore.test',
      metadata: {
        restoreTestId: testId,
        code: error?.code || 'RESTORE_TEST_FAILED',
        command: error?.command || null,
        args: error?.args || null,
        container: error?.container || null,
        databaseName: error?.databaseName || databaseName,
        exitCode: error?.exitCode ?? null,
        signal: error?.signal || null,
        stdout: error?.stdout || '',
        stderr: error?.stderr || '',
      },
    }).catch(() => {});
    if (error instanceof RestoreTestServiceError) throw error;
    throw new RestoreTestServiceError(message, 500, 'RESTORE_TEST_FAILED');
  } finally {
    try {
      await cleanupTemporaryDatabase(testId, databaseName);
      cleanupCompleted = true;
    } catch (error) {
      console.error('Cleanup Test Restore non riuscito.', error.message);
      status = 'failed';
      confidence = 'failed';
    }
    await rm(dumpPath, { force: true });
    await pool.query(
      `update devops_restore_tests
       set status=$2,confidence=$3,message=$4,completed_at=coalesce(completed_at,now()),
           cleanup_completed_at=case when cleanup_completed then cleanup_completed_at else null end,
           duration_ms=$5
       where id=$1`,
      [testId, status, confidence, message, Date.now() - startedAt],
    ).catch(() => {});
    await pool.query(
      `update devops_backups
       set restore_test_status=$2,restore_tested_at=now(),restore_confidence=$3
       where id=$1`,
      [backupId, status, confidence],
    ).catch(() => {});
    await lockClient.query('select pg_advisory_unlock($1::bigint)', [RESTORE_TEST_LOCK_ID]).catch(() => {});
    lockClient.release();
    await writeDevOpsAudit({
      correlationId: randomUUID(),
      operation: cleanupCompleted ? 'restore_test.cleanup_completed' : 'restore_test.cleanup_error',
      backupId,
      userId: user.id,
      status: cleanupCompleted ? 'success' : 'error',
      message: cleanupCompleted ? 'Ambiente database temporaneo rimosso.' : 'Cleanup ambiente database temporaneo non completato.',
      riskOperation: 'restore.test',
      metadata: { restoreTestId: testId },
    }).catch(() => {});
  }
}
