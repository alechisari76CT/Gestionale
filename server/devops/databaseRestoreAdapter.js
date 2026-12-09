import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { createGunzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import pg from 'pg';
import { config } from '../config.js';
import { applicationDatabaseUrl, closeApplicationPool, pool, reopenApplicationPool } from '../db.js';
import { checksumFile, postgresDetails, restoreCommand, verifyRestoredDatabase } from './restoreTestService.js';

const { Pool } = pg;
const SWITCH_LOCK_ID = '817246391030';

export class DatabaseRestoreAdapterError extends Error {
  constructor(message, code = 'DATABASE_RESTORE_FAILED') {
    super(message);
    this.name = 'DatabaseRestoreAdapterError';
    this.code = code;
  }
}

const safePrefix = (value) => String(value).replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
export const databaseName = (databaseUrl = config.databaseUrl) =>
  new URL(applicationDatabaseUrl(databaseUrl)).pathname.replace(/^\//, '');
export const isManagedRestoreDatabaseName = (name) => {
  const stagePrefix = safePrefix(config.restoreDatabasePrefix);
  const recoveryPrefix = safePrefix(config.restoreRecoveryPrefix);
  return /^[a-z0-9_]+$/.test(name)
    && (name.startsWith(stagePrefix) || name.startsWith(recoveryPrefix))
    && name !== databaseName();
};
const quoteName = (name) => {
  if (!isManagedRestoreDatabaseName(name) && name !== databaseName()) {
    throw new DatabaseRestoreAdapterError('Nome database restore non autorizzato.', 'RESTORE_DATABASE_NAME_INVALID');
  }
  return `"${name}"`;
};

const controlPool = () => {
  const url = new URL(config.databaseUrl);
  url.pathname = `/${databaseName() === 'postgres' ? 'template1' : 'postgres'}`;
  return new Pool({ connectionString: url.toString(), max: 2 });
};

const generatedName = (prefix, id) => {
  const compact = String(id).replace(/[^a-z0-9]/gi, '').toLowerCase();
  const name = `${safePrefix(prefix)}${compact}`;
  if (name.length > 63) throw new DatabaseRestoreAdapterError('Nome database temporaneo troppo lungo.', 'RESTORE_DATABASE_NAME_INVALID');
  return name;
};

const waitForApplicationPool = async () => {
  for (let attempt = 1; attempt <= 20; attempt += 1) {
    try {
      await pool.query('select 1');
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new DatabaseRestoreAdapterError('Pool applicativo non ricollegato dopo lo switch.', 'RESTORE_POOL_RECONNECT_FAILED');
};

export const inspectProductionConnections = async (client, productionDatabase = databaseName()) => {
  const { rows } = await client.query(
    `select pid,datname,usename,client_addr,client_port,application_name,state,
            backend_type,backend_start,xact_start,query_start,
            left(query,500) as query
     from pg_stat_activity
     where datname=$1
       and pid<>pg_backend_pid()
     order by backend_start,pid`,
    [productionDatabase],
  );
  return rows;
};

const logProductionConnections = (connections, reason) => {
  console.error('Restore production database connections.', {
    reason,
    database: databaseName(),
    connections,
  });
};

const databaseInventory = async (client) => {
  const { rows } = await client.query('select datname from pg_database');
  return new Set(rows.map((row) => row.datname));
};

export const terminateManagedDatabaseBackends = async (
  client,
  targetDatabase,
  { productionDatabase = databaseName(), reason = 'managed-database-cleanup' } = {},
) => {
  if (targetDatabase === productionDatabase || !isManagedRestoreDatabaseName(targetDatabase)) {
    throw new DatabaseRestoreAdapterError(
      `Terminate backend vietato sul database ${targetDatabase}.`,
      'RESTORE_TERMINATE_PRODUCTION_FORBIDDEN',
    );
  }
  const { rows } = await client.query(
    `select pid,datname,usename,application_name
     from pg_stat_activity
     where datname=$1
       and datname<>$2
       and pid<>pg_backend_pid()`,
    [targetDatabase, productionDatabase],
  );
  console.error('Restore managed database connections.', {
    reason,
    database: targetDatabase,
    productionDatabase,
    connections: rows.map(({ pid, datname, application_name: applicationName }) => ({
      pid,
      database: datname,
      application: applicationName || null,
    })),
  });
  if (!rows.length) return [];
  const { rows: terminated } = await client.query(
    'select pid,pg_terminate_backend(pid) as terminated from pg_stat_activity where pid=any($1::int[]) and datname=$2 and datname<>$3',
    [rows.map((row) => row.pid), targetDatabase, productionDatabase],
  );
  return terminated;
};

const restoreProductionNameInvariant = async (client, {
  productionName,
  fallbackName,
}) => {
  const databases = await databaseInventory(client);
  if (databases.has(productionName)) return { recovered: false };
  if (!fallbackName || !databases.has(fallbackName)) {
    throw new DatabaseRestoreAdapterError(
      `Database ${productionName} assente e fallback ${fallbackName || 'non disponibile'}.`,
      'RESTORE_PRODUCTION_NAME_MISSING',
    );
  }
  await client.query(
    `alter database ${quoteName(fallbackName)}
     rename to ${quoteName(productionName)}`,
  );
  return { recovered: true, fallbackName };
};

export async function getApplicationDataCounts(client = pool) {
  const { rows: [row] } = await client.query(
    `select
      (select count(*)::int from users) users,
      (select count(*)::int from workspace_data) workspace_data,
      (select count(*)::int from configurable_product_families) configurable_product_families,
      (select count(*)::int from configurable_orders) configurable_orders`
  );
  return row;
}

export async function createProductionRestoreAdapter() {
  const restoreTempDirectory = path.resolve(process.cwd(), config.backupDirectory, '.database-restores');
  await mkdir(restoreTempDirectory, { recursive: true, mode: 0o700 });
  return {
    async prepareStage(jobId, backup) {
      const stageName = generatedName(config.restoreDatabasePrefix, jobId);
      const dumpPath = path.join(restoreTempDirectory, `${jobId}.dump`);
      const fileChecksum = await checksumFile(backup.storage_path);
      if (fileChecksum !== backup.checksum_sha256) {
        throw new DatabaseRestoreAdapterError('Checksum backup non coerente.', 'RESTORE_BACKUP_CHECKSUM_MISMATCH');
      }
      await pipeline(createReadStream(backup.storage_path), createGunzip(), createWriteStream(dumpPath, { flags: 'wx' }));
      await pool.query(`create database ${quoteName(stageName)}`);
      try {
        await restoreCommand(dumpPath, stageName, { databaseType: 'managed' });
      } catch (error) {
        const admin = controlPool();
        await admin.query(`drop database if exists ${quoteName(stageName)}`);
        await admin.end();
        throw error;
      } finally {
        await rm(dumpPath, { force: true });
      }
      return { stageName, dumpPath: null };
    },
    async validateStage(stageName) {
      if (!isManagedRestoreDatabaseName(stageName)) throw new DatabaseRestoreAdapterError('Stage database non autorizzato.', 'RESTORE_DATABASE_NAME_INVALID');
      const restored = await verifyRestoredDatabase(stageName, { databaseType: 'managed' });
      const details = postgresDetails(stageName);
      const stagePool = new Pool({ connectionString: details.connectionString, max: 2 });
      try {
        const { rows: transientJobs } = await stagePool.query(
          `select id,type,environment,status,correlation_id,started_at,updated_at,current_step
           from devops_jobs
           where status in ('queued','running','rolling_back')
             and (type like 'sync_%' or type in ('deploy_software','rollback_software','restore_database','application_update'))
           order by created_at`,
        );
        console.error('Restore stage transient synchronization jobs.', {
          stageName,
          jobs: transientJobs.map((job) => ({
            jobId: job.id,
            software: job.type,
            environment: job.environment,
            status: job.status,
            active: ['running', 'rolling_back'].includes(job.status),
            correlationId: job.correlation_id,
            currentStep: job.current_step,
            startedAt: job.started_at,
            updatedAt: job.updated_at,
          })),
        });
        if (transientJobs.length) {
          const { rowCount } = await stagePool.query(
            `update devops_jobs
             set status='failed',
                 error_code='SYNC_IMPORTED_TRANSIENT_JOB',
                 error_message='Job sincronizzazione transitorio neutralizzato durante il ripristino.',
                 completed_at=coalesce(completed_at,now()),
                 updated_at=now()
             where status in ('queued','running','rolling_back')
               and (type like 'sync_%' or type in ('deploy_software','rollback_software','restore_database','application_update'))`
          );
          console.error('Restore stage transient synchronization jobs neutralized.', {
            stageName,
            count: rowCount,
            jobs: transientJobs.map((job) => job.id),
          });
        }
        const counts = await getApplicationDataCounts(stagePool);
        const { rows: [health] } = await stagePool.query('select 1 as healthy');
        if (health?.healthy !== 1) throw new DatabaseRestoreAdapterError('Health database temporaneo fallita.', 'RESTORE_STAGE_HEALTH_FAILED');
        if (restored.confidence === 'failed') throw new DatabaseRestoreAdapterError('Validazione database temporaneo fallita.', 'RESTORE_VALIDATION_FAILED');
        return { ...restored, counts, preSwitchHealth: 'ok' };
      } finally {
        await stagePool.end();
      }
    },
    async switchDatabase(stageName, jobId) {
      if (!isManagedRestoreDatabaseName(stageName)) throw new DatabaseRestoreAdapterError('Stage database non autorizzato.', 'RESTORE_DATABASE_NAME_INVALID');
      const currentName = databaseName();
      const recoveryName = generatedName(config.restoreRecoveryPrefix, jobId);
      const admin = controlPool();
      const client = await admin.connect();
      let renamedCurrent = false;
      let activatedStage = false;
      let applicationPoolClosed = false;
      let applicationPoolReopened = false;
      try {
        const { rows: [lock] } = await client.query('select pg_try_advisory_lock($1::bigint) acquired', [SWITCH_LOCK_ID]);
        if (!lock?.acquired) throw new DatabaseRestoreAdapterError('Un altro switch database è attivo.', 'RESTORE_SWITCH_IN_PROGRESS');
        await closeApplicationPool();
        applicationPoolClosed = true;
        let productionConnections = [];
        for (let attempt = 1; attempt <= config.deployHealthAttempts; attempt += 1) {
          productionConnections = await inspectProductionConnections(client, currentName);
          logProductionConnections(productionConnections, `before-switch-attempt-${attempt}`);
          if (!productionConnections.length) break;
          if (attempt < config.deployHealthAttempts) {
            await new Promise((resolve) => setTimeout(resolve, config.deployHealthIntervalMs));
          }
        }
        if (productionConnections.length) {
          const details = productionConnections.map((row) =>
            `pid=${row.pid} user=${row.usename} addr=${row.client_addr || 'locale'}:${row.client_port || '-'} state=${row.state} app=${row.application_name || '-'} backend=${row.backend_type}`
          ).join('; ');
          const error = new DatabaseRestoreAdapterError(
            `Switch annullato: ${productionConnections.length} connessioni attive su ${currentName}; il database principale non viene terminato. ${details}`,
            'RESTORE_PRODUCTION_CONNECTIONS_ACTIVE',
          );
          error.connections = productionConnections;
          throw error;
        }
        await client.query(`alter database ${quoteName(currentName)} rename to ${quoteName(recoveryName)}`);
        renamedCurrent = true;
        await client.query(`alter database ${quoteName(stageName)} rename to ${quoteName(currentName)}`);
        activatedStage = true;
        reopenApplicationPool();
        applicationPoolReopened = true;
        const parentPid = Number(process.env.GESTIONALE_SYNC_PARENT_PID || 0);
        if (parentPid > 0) {
          try { process.kill(parentPid, 'SIGUSR1'); } catch {}
        }
        await waitForApplicationPool();
        return { currentName, recoveryName, stageName, switchedAt: new Date().toISOString() };
      } catch (error) {
        try {
          await restoreProductionNameInvariant(client, {
            productionName: currentName,
            fallbackName: renamedCurrent ? recoveryName : null,
          });
        } catch (invariantError) {
          error.code = invariantError.code || error.code;
          error.message = `${error.message} ${invariantError.message}`.trim();
        }
        if (activatedStage) {
          error.switchCompleted = true;
          error.recoveryName = recoveryName;
          error.failedDatabaseName = currentName;
        }
        throw error;
      } finally {
        if (applicationPoolClosed && !applicationPoolReopened) {
          try { reopenApplicationPool(); } catch {}
        }
        await client.query('select pg_advisory_unlock($1::bigint)', [SWITCH_LOCK_ID]).catch(() => {});
        client.release();
        await admin.end();
      }
    },
    async prepareRecovery(recoveryBackup, jobId) {
      const recoveryStage = generatedName(`${config.restoreDatabasePrefix}recovery_`, `${jobId}recovery`);
      const dumpPath = path.join(restoreTempDirectory, `${jobId}-recovery.dump`);
      const checksum = await checksumFile(recoveryBackup.storage_path);
      if (checksum !== recoveryBackup.checksum_sha256) {
        throw new DatabaseRestoreAdapterError('Checksum backup preventivo non coerente.', 'RESTORE_PREVENTIVE_BACKUP_MISMATCH');
      }
      await pipeline(createReadStream(recoveryBackup.storage_path), createGunzip(), createWriteStream(dumpPath, { flags: 'wx' }));
      await pool.query(`create database ${quoteName(recoveryStage)}`);
      try {
        await restoreCommand(dumpPath, recoveryStage, { databaseType: 'managed' });
        const validation = await verifyRestoredDatabase(recoveryStage, { databaseType: 'managed' });
        if (validation.confidence === 'failed') throw new DatabaseRestoreAdapterError('Backup preventivo non valido per recovery.', 'RESTORE_PREVENTIVE_INVALID');
        return { recoveryStage, validation };
      } finally {
        await rm(dumpPath, { force: true });
      }
    },
    async switchToRecovery(recoveryStage, jobId) {
      if (!isManagedRestoreDatabaseName(recoveryStage)) throw new DatabaseRestoreAdapterError('Database recovery non autorizzato.', 'RESTORE_DATABASE_NAME_INVALID');
      const currentName = databaseName();
      const failedName = generatedName(`${config.restoreRecoveryPrefix}failed_`, jobId);
      const admin = controlPool();
      const client = await admin.connect();
      let currentRenamed = false;
      let applicationPoolClosed = false;
      let applicationPoolReopened = false;
      try {
        await closeApplicationPool();
        applicationPoolClosed = true;
        const productionConnections = await inspectProductionConnections(client, currentName);
        logProductionConnections(productionConnections, 'before-recovery-switch');
        if (productionConnections.length) {
          const error = new DatabaseRestoreAdapterError(
            `Recovery annullato: ${productionConnections.length} connessioni attive su ${currentName}; il database principale non viene terminato.`,
            'RESTORE_PRODUCTION_CONNECTIONS_ACTIVE',
          );
          error.connections = productionConnections;
          throw error;
        }
        await client.query(`alter database ${quoteName(currentName)} rename to ${quoteName(failedName)}`);
        currentRenamed = true;
        await client.query(`alter database ${quoteName(recoveryStage)} rename to ${quoteName(currentName)}`);
        reopenApplicationPool();
        applicationPoolReopened = true;
        const parentPid = Number(process.env.GESTIONALE_SYNC_PARENT_PID || 0);
        if (parentPid > 0) {
          try { process.kill(parentPid, 'SIGUSR1'); } catch {}
        }
        await waitForApplicationPool();
        return { currentName, failedName, recoveredFrom: recoveryStage };
      } catch (error) {
        try {
          await restoreProductionNameInvariant(client, {
            productionName: currentName,
            fallbackName: currentRenamed ? failedName : recoveryStage,
          });
        } catch (invariantError) {
          error.code = invariantError.code || error.code;
          error.message = `${error.message} ${invariantError.message}`.trim();
        }
        throw error;
      } finally {
        if (applicationPoolClosed && !applicationPoolReopened) {
          try { reopenApplicationPool(); } catch {}
        }
        client.release();
        await admin.end();
      }
    },
    async healthCheck() {
      const response = await fetch(config.deployHealthUrl, { signal: AbortSignal.timeout(5000) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.status !== 'ok') throw new DatabaseRestoreAdapterError('Health check post-switch fallito.', 'RESTORE_HEALTH_FAILED');
      return { healthy: true, status: response.status, environment: body.environment };
    },
    async cleanupFailed(stageName) {
      if (!stageName || !isManagedRestoreDatabaseName(stageName)) return;
      const admin = controlPool();
      await terminateManagedDatabaseBackends(admin, stageName, {
        reason: 'cleanup-failed-stage',
      }).catch(() => {});
      await admin.query(`drop database if exists ${quoteName(stageName)}`).catch(() => {});
      await admin.end();
    },
  };
}

export async function createRestoreSimulationAdapter({ failRestore = false, failSwitch = false, failHealth = false, failRecovery = false } = {}) {
  const calls = [];
  return {
    calls,
    async createPreventiveBackup() { calls.push('createPreventiveBackup'); return { id: 'preventive-simulated' }; },
    async prepareStage() {
      calls.push('prepareStage');
      if (failRestore) throw new DatabaseRestoreAdapterError('Restore simulato fallito.', 'RESTORE_TEMP_FAILED');
      return { stageName: 'gestionale_restore_stage_simulated' };
    },
    async validateStage() {
      calls.push('validateStage');
      return {
        confidence: 'pass',
        checks: [{ code: 'required_schema', passed: true, severity: 'error' }],
        counts: { users: 6, workspace_data: 19, configurable_product_families: 2, configurable_orders: 1 },
        tablesCount: 40,
        preSwitchHealth: 'ok',
      };
    },
    async switchDatabase() {
      calls.push('switchDatabase');
      if (failSwitch) {
        const error = new DatabaseRestoreAdapterError('Switch simulato fallito dopo l’attivazione.', 'RESTORE_SWITCH_FAILED');
        error.switchCompleted = true;
        throw error;
      }
      return { recoveryName: 'gestionale_recovery_simulated' };
    },
    async healthCheck() {
      calls.push('healthCheck');
      if (failHealth && !calls.includes('switchToRecovery')) throw new DatabaseRestoreAdapterError('Health simulato fallito.', 'RESTORE_HEALTH_FAILED');
      if (failRecovery && calls.includes('switchToRecovery')) throw new DatabaseRestoreAdapterError('Recovery health simulato fallito.', 'RESTORE_RECOVERY_HEALTH_FAILED');
      return { healthy: true, status: 200 };
    },
    async prepareRecovery() {
      calls.push('prepareRecovery');
      if (failRecovery) throw new DatabaseRestoreAdapterError('Recovery simulato fallito.', 'RESTORE_RECOVERY_FAILED');
      return { recoveryStage: 'gestionale_restore_stage_recovery_simulated' };
    },
    async switchToRecovery() { calls.push('switchToRecovery'); return { recovered: true }; },
    async cleanupFailed() { calls.push('cleanupFailed'); },
    async captureCounts() { calls.push('captureCounts'); return { users: 6, workspace_data: 19, configurable_product_families: 2, configurable_orders: 1 }; },
    async reconcileControlState() { calls.push('reconcileControlState'); },
  };
}
