import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { pool } from '../db.js';
import { createManualBackup, verifyBackup, writeDevOpsAudit } from './backupService.js';
import { startRestoreTest } from './restoreTestService.js';
import { createSoftwarePackage } from './localPublishService.js';
import { runDatabaseRestoreJob } from './databaseRestoreService.js';
import { resolveSynchronizationConfiguration } from './synchronizationConfigurationService.js';

export const SYNCHRONIZATION_TIMEOUT_MS = 20 * 60 * 1000;
export const SYNCHRONIZATION_STALE_JOB_MS = 20 * 60 * 1000;
export const SYNCHRONIZATION_QUEUED_STALE_JOB_MS = 5 * 60 * 1000;
export const SYNCHRONIZATION_WORKER_STALE_MS = 30 * 1000;
export const SYNCHRONIZATION_TYPES = Object.freeze({
  'application:pc-to-server': 'sync_application_pc_to_server',
  'application:server-to-pc': 'sync_application_server_to_pc',
  'archives:pc-to-server': 'sync_archives_pc_to_server',
  'archives:server-to-pc': 'sync_archives_server_to_pc',
});

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const isSynchronizationJobStale = (job, now = Date.now(), options = {}) => {
  const status = String(job?.status || '');
  if (!['running', 'rolling_back', 'queued'].includes(status)) return false;
  const timestamp = job.updated_at || job.started_at || job.created_at;
  if (!timestamp) return options.startup === true;
  const ageMs = Math.max(0, now - new Date(timestamp).getTime());
  if (['running', 'rolling_back'].includes(status)
      && ageMs >= (options.workerThresholdMs ?? SYNCHRONIZATION_WORKER_STALE_MS)) {
    const workerPid = Number(job.result?.workerPid || job.worker_pid || 0);
    if (!workerPid) return true;
    if (options.workerAlive != null && !options.workerAlive(workerPid)) return true;
  }
  const threshold = status === 'queued'
    ? (options.queuedThresholdMs ?? SYNCHRONIZATION_QUEUED_STALE_JOB_MS)
    : (options.thresholdMs ?? SYNCHRONIZATION_STALE_JOB_MS);
  return options.startup === true || ageMs >= threshold;
};

export class SynchronizationError extends Error {
  constructor(message, statusCode = 500, code = 'SYNCHRONIZATION_ERROR') {
    super(message);
    this.name = 'SynchronizationError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const publicJob = (row) => ({
  id: row.id,
  kind: String(row.type || '').startsWith('sync_application_') ? 'application' : 'archives',
  direction: String(row.type || '').endsWith('pc_to_server') ? 'pc-to-server' : 'server-to-pc',
  status: row.status,
  progressPercent: row.progress_percent,
  currentStep: row.current_step,
  result: row.result || {},
  errorCode: row.error_code,
  errorMessage: row.error_message,
  user: row.user_name || null,
  startedAt: row.started_at,
  completedAt: row.completed_at,
  createdAt: row.created_at,
});

const publicEvent = (row) => ({
  id: row.id,
  step: row.step,
  level: row.level,
  message: row.message,
  progressPercent: row.progress_percent,
  createdAt: row.created_at,
});

export const shouldDeferSynchronizationClaim = (type) =>
  type === 'sync_archives_pc_to_server';

export const logPcToServerArchiveJob = (event, row, detail = {}) => {
  if (row?.type !== 'sync_archives_pc_to_server') return;
  console.error(event, {
    jobId: row.id,
    correlationId: row.correlation_id,
    status: row.status,
    active: ['running', 'rolling_back'].includes(row.status),
    step: row.current_step,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    ...detail,
  });
};

export const addSynchronizationEvent = async (jobId, step, level, message, progressPercent) => {
  await pool.query(
    `insert into devops_job_events(job_id,step,level,message,progress_percent)
     values ($1,$2,$3,$4,$5)`,
    [jobId, step, level, message, progressPercent],
  );
  const { rows: [job] } = await pool.query(
    `update devops_jobs set current_step=$2,progress_percent=$3,updated_at=now() where id=$1 returning *`,
    [jobId, step, progressPercent],
  );
  logPcToServerArchiveJob('JOB STEP CHANGED', job);
};

export async function runVerifiedBackup(user) {
  const backup = await createManualBackup(user);
  const verified = await verifyBackup(backup.id, user);
  const restoreTest = await startRestoreTest(verified.id, user);
  if (restoreTest.status !== 'passed' || !['pass', 'pass_with_warning'].includes(restoreTest.confidence)) {
    throw new SynchronizationError('Il backup automatico non è utilizzabile per il ripristino.', 422, 'SYNC_BACKUP_INVALID');
  }
  return { backup: verified, restoreTest };
}

export async function createIncomingArchiveBackup({ body, checksumSha256, fileName, user }) {
  if (!Buffer.isBuffer(body) || !body.length) {
    throw new SynchronizationError('Archivio ricevuto non valido.', 422, 'SYNC_ARCHIVE_INVALID');
  }
  if (!/^[0-9a-f]{64}$/i.test(String(checksumSha256 || ''))) {
    throw new SynchronizationError('Checksum archivio non valido.', 422, 'SYNC_ARCHIVE_CHECKSUM_INVALID');
  }
  const { createHash } = await import('node:crypto');
  const actualChecksum = createHash('sha256').update(body).digest('hex');
  if (actualChecksum !== String(checksumSha256).toLowerCase()) {
    throw new SynchronizationError('Checksum archivio non coerente.', 422, 'SYNC_ARCHIVE_CHECKSUM_MISMATCH');
  }
  const directory = path.resolve(process.cwd(), config.backupDirectory, 'synchronized-imports');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const id = randomUUID();
  const safeName = String(fileName || `sincronizzazione-${id}.dump.gz`).replace(/[^a-zA-Z0-9_.-]/g, '_');
  const storagePath = path.join(directory, `${id}-${safeName}`);
  await writeFile(storagePath, body, { mode: 0o600, flag: 'wx' });
  const database = new URL(config.databaseUrl);
  let createdBackupId = null;
  try {
    const { rows: [backup] } = await pool.query(
      `insert into devops_backups
        (file_name,storage_path,environment,database_name,backup_type,format,compression,
         size_bytes,checksum_sha256,integrity_status,status,created_by,completed_at)
       values ($1,$2,$3,$4,'manual','pg-custom','gzip',$5,$6,'valid','completed',$7,now())
       returning id`,
      [
        path.basename(storagePath),
        storagePath,
        config.appEnvironment,
        decodeURIComponent(database.pathname.replace(/^\//, '')),
        body.length,
        actualChecksum,
        user?.id || null,
      ],
    );
    createdBackupId = backup.id;
    const verified = await verifyBackup(backup.id, user);
    const restoreTest = await startRestoreTest(verified.id, user);
    if (restoreTest.status !== 'passed' || !['pass', 'pass_with_warning'].includes(restoreTest.confidence)) {
      throw new SynchronizationError('L’archivio ricevuto non supera il controllo di ripristino.', 422, 'SYNC_ARCHIVE_RESTORE_TEST_FAILED');
    }
    return { backup: verified, restoreTest, storagePath };
  } catch (error) {
    await rm(storagePath, { force: true });
    if (createdBackupId) await pool.query('delete from devops_backups where id=$1', [createdBackupId]).catch(() => {});
    throw error;
  }
}

export async function getSynchronizationActor(publisherId, publisherName) {
  const { rows: [actor] } = await pool.query(
    `select id,username,display_name,role
     from users
     where active and role in ('admin','super_admin')
       and ($1='' or id::text=$1 or display_name=$2 or username=$2)
     order by id limit 1`,
    [String(publisherId || ''), String(publisherName || '')],
  );
  if (actor) return actor;
  const { rows: [admin] } = await pool.query(
    "select id,username,display_name,role from users where active and role in ('admin','super_admin') order by id limit 1",
  );
  if (!admin) throw new SynchronizationError('Nessun amministratore disponibile per la sincronizzazione.', 503, 'SYNC_ADMIN_UNAVAILABLE');
  return admin;
}

export async function prepareSoftwareSynchronizationExport(user) {
  const preventive = await runVerifiedBackup(user);
  const prepared = await createSoftwarePackage();
  await writeDevOpsAudit({
    correlationId: randomUUID(),
    operation: 'synchronization.software.exported',
    userId: user.id,
    status: 'success',
    message: 'Pacchetto applicazione preparato dopo backup verificato.',
    riskOperation: 'deploy.publish',
    metadata: {
      backupId: preventive.backup.id,
      version: prepared.manifest.version,
      checksumSha256: prepared.manifest.checksumSha256,
      fileCount: prepared.fileCount,
    },
  });
  return { ...prepared, preventive };
}

export async function prepareArchiveSynchronizationExport(user) {
  const preventive = await runVerifiedBackup(user);
  const { rows: [backup] } = await pool.query(
    'select id,storage_path,file_name,size_bytes,checksum_sha256 from devops_backups where id=$1',
    [preventive.backup.id],
  );
  return { backup, restoreTest: preventive.restoreTest, preventive };
}

export async function restoreIncomingSynchronizationArchive({ body, checksumSha256, fileName, user }) {
  const preventive = await runVerifiedBackup(user);
  const imported = await createIncomingArchiveBackup({ body, checksumSha256, fileName, user });
  const correlationId = randomUUID();
  await recoverInterruptedSynchronizationJobs();
  const client = await pool.connect();
  let job;
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(817246391035::bigint)');
    const { rows: detectedActiveJobs } = await client.query(
      `select id,type,environment,status,correlation_id,started_at,updated_at,current_step
       from devops_jobs
       where environment=$1 and status in ('running','rolling_back')
       order by created_at
       for update`,
      [config.appEnvironment],
    );
    const importedPcToServerJobs = detectedActiveJobs
      .filter((activeJob) => activeJob.type === 'sync_archives_pc_to_server');
    if (importedPcToServerJobs.length) {
      const { rows: cancelledImportedJobs } = await client.query(
        `update devops_jobs
         set status='failed',
             error_code='SYNC_IMPORTED_ACTIVE_JOB',
             error_message='Job PC to Server importato dal backup finale; nessun worker esiste sul server.',
             completed_at=now(),updated_at=now()
         where id=any($1::uuid[]) and type='sync_archives_pc_to_server'
           and status in ('running','rolling_back')
         returning *`,
        [importedPcToServerJobs.map((activeJob) => activeJob.id)],
      );
      for (const cancelledJob of cancelledImportedJobs) {
        logPcToServerArchiveJob('JOB FAILED', cancelledJob, {
          reason: 'imported_pc_to_server_job_cannot_have_remote_worker',
        });
      }
    }
    const activeJobs = detectedActiveJobs
      .filter((activeJob) => activeJob.type !== 'sync_archives_pc_to_server');
    console.error('Synchronization remote restore job creation.', {
      candidate: {
        software: 'restore_database',
        environment: config.appEnvironment,
        status: 'running',
        active: true,
        correlationId,
      },
      activeSoftwareJobs: activeJobs.map((activeJob) => ({
        jobId: activeJob.id,
        software: activeJob.type,
        environment: activeJob.environment,
        status: activeJob.status,
        active: true,
        correlationId: activeJob.correlation_id,
        startedAt: activeJob.started_at,
        updatedAt: activeJob.updated_at,
        currentStep: activeJob.current_step,
      })),
    });
    if (activeJobs.length) {
      throw new SynchronizationError(
        `Creazione restore annullata: esiste già un job attivo ${activeJobs[0].type} (${activeJobs[0].id}).`,
        409,
        'SYNC_ACTIVE_JOB_CONFLICT',
      );
    }
    const { rows } = await client.query(
      `insert into devops_jobs
        (type,environment,status,risk_level,user_id,correlation_id,preview,current_step,started_at)
       values ('restore_database',$1,'running','critical',$2,$3,$4,'restore.started',now())
       returning *`,
      [
        config.appEnvironment,
        user.id,
        correlationId,
        {
          operation: 'restore_database',
          backup: { id: imported.backup.id },
          source: 'synchronization',
          preventiveBackupId: preventive.backup.id,
        },
      ],
    );
    job = rows[0];
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => {});
    if (error?.code === '23505') {
      throw new SynchronizationError(
        'Creazione restore annullata: rilevato un altro job attivo durante il claim.',
        409,
        'SYNC_ACTIVE_JOB_CONFLICT',
      );
    }
    throw error;
  } finally {
    client.release();
  }
  await runDatabaseRestoreJob(job.id, user);
  const { rows: [finalJob] } = await pool.query('select status,result,error_code,error_message from devops_jobs where id=$1', [job.id]);
  if (finalJob?.status !== 'succeeded') {
    throw new SynchronizationError(
      finalJob?.error_message || 'Ripristino archivi non completato.',
      409,
      finalJob?.error_code || 'SYNC_ARCHIVE_RESTORE_FAILED',
    );
  }
  return {
    status: 'completed',
    preventiveBackupId: preventive.backup.id,
    importedBackupId: imported.backup.id,
    restoreJobId: job.id,
    result: finalJob.result || {},
  };
}

export const isSynchronizationLocalRequest = (host) => {
  let hostname = '';
  try {
    hostname = new URL(`http://${String(host || '')}`).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return false;
  }
  return ['localhost', '127.0.0.1', '::1'].includes(hostname);
};

export async function startSynchronization(user, kind, direction, options = {}) {
  if (!['admin', 'super_admin'].includes(user?.role)) {
    throw new SynchronizationError('Operazione consentita esclusivamente agli amministratori.', 403, 'SYNC_ADMIN_REQUIRED');
  }
  const type = SYNCHRONIZATION_TYPES[`${kind}:${direction}`];
  if (!type) throw new SynchronizationError('Direzione sincronizzazione non valida.', 422, 'SYNC_DIRECTION_INVALID');
  if (!isSynchronizationLocalRequest(options.requestHost)) {
    throw new SynchronizationError('Apri la copia del gestionale installata sul PC per eseguire questa sincronizzazione.', 409, 'SYNC_REQUIRES_PC');
  }
  const remote = await resolveSynchronizationConfiguration();
  if (!remote.productionUrl || !remote.uploadSecret) {
    throw new SynchronizationError('La sincronizzazione con l’ambiente online non è ancora configurata.', 503, 'SYNC_REMOTE_UNCONFIGURED');
  }
  await recoverInterruptedSynchronizationJobs();
  const correlationId = randomUUID();
  let job;
  try {
    const { rows } = await pool.query(
      `insert into devops_jobs
        (type,environment,status,risk_level,user_id,correlation_id,preview,current_step)
       values ($1,$2,'queued','critical',$3,$4,$5,'backup')
       returning *`,
      [
        type,
        config.appEnvironment,
        user.id,
        correlationId,
        {
          kind,
          direction,
          automaticBackup: true,
          softwareOnly: kind === 'application',
          databaseReplacement: kind === 'archives',
        },
      ],
    );
    job = rows[0];
    logPcToServerArchiveJob('JOB CREATED', job);
  } catch (error) {
    if (error.code === '23505') {
      throw new SynchronizationError('È già in corso un’altra sincronizzazione.', 409, 'SYNC_IN_PROGRESS');
    }
    throw error;
  }
  await addSynchronizationEvent(job.id, 'backup', 'info', 'Backup automatico obbligatorio in preparazione.', 5);
  await writeDevOpsAudit({
    correlationId,
    operation: 'synchronization.started',
    userId: user.id,
    status: 'started',
    message: `Sincronizzazione ${kind} ${direction} avviata.`,
    riskOperation: kind === 'application' ? 'deploy.publish' : 'database.restore',
    metadata: { jobId: job.id, kind, direction },
  });
  const workerPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'synchronizationWorker.js');
  const child = spawn(process.execPath, [workerPath, job.id], {
    cwd: process.cwd(),
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, GESTIONALE_SYNC_PARENT_PID: String(process.pid) },
  });
  child.unref();
  if (child.pid) {
    await pool.query(
      `update devops_jobs
       set result=coalesce(result,'{}'::jsonb)||jsonb_build_object('workerPid',$2::int,'workerStartedAt',$3::text),
           updated_at=now()
       where id=$1`,
      [job.id, child.pid, new Date().toISOString()],
    ).catch((error) => {
      console.error('Synchronization worker PID persistence failed.', {
        jobId: job.id,
        pid: child.pid,
        error: error.message,
      });
    });
  }
  console.error('Synchronization worker spawned.', {
    jobId: job.id,
    type: job.type,
    environment: job.environment,
    pid: child.pid || null,
    workerPath,
  });
  child.once('error', async (error) => {
    console.error('Synchronization worker spawn failed.', {
      jobId: job.id,
      type: job.type,
      environment: job.environment,
      error: error.message,
    });
    await pool.query(
      `update devops_jobs
       set status='failed',error_code='SYNC_WORKER_FAILED',error_message=$2,
           completed_at=now(),updated_at=now()
       where id=$1 and status='queued'`,
      [job.id, `Avvio sincronizzazione non riuscito: ${error.message}`],
    ).catch(() => {});
  });
  return getSynchronizationJob(job.id);
}

export async function claimSynchronizationJob(jobId, db = pool) {
  const client = db.connect ? await db.connect() : db;
  let released = false;
  try {
    if (client.query && db.connect) await client.query('begin');
    await recoverInterruptedSynchronizationJobs({ db: client });
    if (client.query && db.connect) await client.query('select pg_advisory_xact_lock(817246391035::bigint)');
    const { rows: [job] } = await client.query(
      `select id,type,environment,status,correlation_id
       from devops_jobs
       where id=$1 and type like 'sync_%'
       for update`,
      [jobId],
    );
    if (!job || job.status !== 'queued') {
      const error = new SynchronizationError(
        `Sincronizzazione ${jobId} non più in stato queued.`,
        409,
        'SYNC_CLAIM_STATE_INVALID',
      );
      error.job = job || null;
      throw error;
    }
    const { rows: activeJobs } = await client.query(
      `select id,type,environment,status,correlation_id
       from devops_jobs
       where environment=$1
         and status in ('running','rolling_back')
         and id<>$2
       order by updated_at`,
      [job.environment, job.id],
    );
    console.error('Synchronization worker claim.', {
      jobId: job.id,
      type: job.type,
      environment: job.environment,
      status: job.status,
      correlationId: job.correlation_id,
      activeJobs,
    });
    if (activeJobs.length) {
      const error = new SynchronizationError(
        `Claim sincronizzazione annullato: job attivo ${activeJobs[0].type} (${activeJobs[0].id}) in ${activeJobs[0].environment}.`,
        409,
        'SYNC_ACTIVE_JOB_CONFLICT',
      );
      error.activeJobs = activeJobs;
      throw error;
    }
    const { rows: [claimed] } = await client.query(
      `update devops_jobs
       set status='running',started_at=coalesce(started_at,now()),updated_at=now()
       where id=$1 and status='queued'
       returning *`,
      [job.id],
    );
    if (!claimed) {
      throw new SynchronizationError(
        `Sincronizzazione ${job.id} persa durante il claim.`,
        409,
        'SYNC_CLAIM_LOST',
      );
    }
    if (db.connect) await client.query('commit');
    logPcToServerArchiveJob('JOB STARTED', claimed);
    return claimed;
  } catch (error) {
    if (db.connect) await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    if (db.connect) {
      client.release();
      released = true;
    }
    void released;
  }
}

export async function recoverInterruptedSynchronizationJobs({ startup = false, db = pool } = {}) {
  const now = Date.now();
  const { rows } = await db.query(
    `select id,type,environment,status,correlation_id,user_id,started_at,updated_at,created_at,current_step,result
     from devops_jobs
     where type like 'sync_%'
       and status in ('running','rolling_back','queued')
       and (
         $1::boolean
         or (
           status='queued'
           and updated_at <= now() - ($2::int * interval '1 millisecond')
         )
         or (
           status in ('running','rolling_back')
           and updated_at <= now() - ($3::int * interval '1 millisecond')
         )
       )
     order by updated_at`,
    [startup, SYNCHRONIZATION_QUEUED_STALE_JOB_MS, SYNCHRONIZATION_WORKER_STALE_MS],
  );
  for (const job of rows) {
    const workerPid = Number(job.result?.workerPid || 0);
    const workerAlive = (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch (error) {
        return error.code === 'EPERM';
      }
    };
    if (!isSynchronizationJobStale(job, now, { startup, workerAlive })) continue;
    const ageMs = now - new Date(job.updated_at || job.started_at || job.created_at).getTime();
    console.error('Synchronization stale job recovered.', {
      jobId: job.id,
      software: job.type,
      environment: job.environment,
      status: job.status,
      active: ['running', 'rolling_back'].includes(job.status),
      correlationId: job.correlation_id,
      startedAt: job.started_at,
      updatedAt: job.updated_at,
      ageMs,
      ageSeconds: Math.max(0, Math.floor(ageMs / 1000)),
      lastStep: job.current_step,
      workerPid: workerPid || null,
      workerAlive: workerPid ? workerAlive(workerPid) : false,
      reason: startup ? 'server_restart' : (workerPid ? 'stale_worker_timeout' : 'worker_missing'),
    });
    const { rowCount } = await db.query(
      `update devops_jobs
       set status='failed',
           error_code=$2,
           error_message=$3,
           completed_at=now(),
           updated_at=now()
       where id=$1 and status in ('running','rolling_back','queued')`,
      [
        job.id,
        startup ? 'SYNC_SERVER_RESTARTED' : 'SYNC_JOB_STALE',
        startup
          ? 'Sincronizzazione interrotta dal riavvio del server.'
          : `Sincronizzazione ferma da ${Math.max(1, Math.floor(ageMs / 1000))} secondi.`,
      ],
    );
    if (!rowCount) continue;
    await addSynchronizationEvent(
      job.id,
      'stale_job_recovered',
      'error',
      startup
        ? 'Job sincronizzazione orfano marcato failed dopo il riavvio del server.'
        : 'Job sincronizzazione stale marcato failed; una nuova sincronizzazione è ora consentita.',
      100,
    ).catch((eventError) => {
      console.error('Impossibile registrare recovery job stale.', {
        jobId: job.id,
        error: eventError.message,
      });
    });
  }
  return rows.length;
}

export async function getSynchronizationJob(jobId) {
  if (!UUID_PATTERN.test(String(jobId))) throw new SynchronizationError('ID sincronizzazione non valido.', 400, 'SYNC_JOB_ID_INVALID');
  const { rows: [row] } = await pool.query(
    `select j.*,coalesce(u.display_name,u.username) as user_name
     from devops_jobs j
     left join users u on u.id=j.user_id
     where j.id=$1 and j.type like 'sync_%'`,
    [jobId],
  );
  if (!row) throw new SynchronizationError('Sincronizzazione non trovata.', 404, 'SYNC_JOB_NOT_FOUND');
  return publicJob(row);
}

export async function getSynchronizationEvents(jobId) {
  await getSynchronizationJob(jobId);
  const { rows } = await pool.query(
    'select * from devops_job_events where job_id=$1 order by created_at,id',
    [jobId],
  );
  return rows.map(publicEvent);
}

export async function getSynchronizationStatus(requestHost = '') {
  await recoverInterruptedSynchronizationJobs();
  const [{ rows: jobs }, { rows: backups }] = await Promise.all([
    pool.query(
      `select j.*,coalesce(u.display_name,u.username) as user_name
       from devops_jobs j
       left join users u on u.id=j.user_id
       where j.type like 'sync_%'
       order by j.created_at desc
       limit 10`,
    ),
    pool.query(
      `select id,created_at,created_by,integrity_status,restore_test_status,restore_confidence,status
       from devops_backups
       order by created_at desc limit 5`,
    ),
  ]);
  const remote = await resolveSynchronizationConfiguration();
  return {
    localSideAvailable: isSynchronizationLocalRequest(requestHost),
    remoteConfigured: Boolean(remote.productionUrl && remote.uploadSecret),
    productionUrl: remote.productionUrl || '',
    secretConfigured: Boolean(remote.uploadSecret),
    jobs: jobs.map(publicJob),
    backups: backups.map((backup) => ({
      id: backup.id,
      createdAt: backup.created_at,
      integrityStatus: backup.integrity_status,
      restoreTestStatus: backup.restore_test_status,
      restoreConfidence: backup.restore_confidence,
      status: backup.status,
    })),
  };
}

export async function ensureSynchronizationJobAfterRestore(originalJob, db = pool) {
  const { rows: existingRows } = await db.query(
    `select id,status,type,environment,correlation_id
     from devops_jobs
     where id=$1 or correlation_id=$2
     order by case when id=$1 then 0 else 1 end
     limit 1`,
    [originalJob.id, originalJob.correlation_id],
  );
  const existing = existingRows[0];
  const { rows: activeJobs } = await db.query(
    `select id,type,environment,status,correlation_id
     from devops_jobs
     where environment=$1 and status in ('running','rolling_back')
     order by created_at`,
    [originalJob.environment],
  );
  const candidate = {
    jobId: originalJob.id,
    software: originalJob.type,
    environment: originalJob.environment,
    status: 'queued',
    active: false,
    correlationId: originalJob.correlation_id,
  };
  console.error('Synchronization parent reconstruction.', {
    candidate,
    existingJob: existing || null,
    activeSoftwareJobs: activeJobs.map((job) => ({
      jobId: job.id,
      software: job.type,
      environment: job.environment,
      status: job.status,
      active: ['running', 'rolling_back'].includes(job.status),
      correlationId: job.correlation_id,
    })),
  });
  if (existing) {
    return {
      restored: false,
      jobId: existing.id,
      status: existing.status,
      type: existing.type,
      environment: existing.environment,
      candidate,
      activeJobs,
    };
  }
  const { rowCount } = await db.query(
    `insert into devops_jobs
      (id,type,environment,status,risk_level,progress_percent,current_step,user_id,correlation_id,
       preview,result,error_code,error_message,started_at,completed_at,created_at,updated_at)
     values ($1,$2,$3,$4,$5,$6,$7,null,$8,$9,$10,$11,$12,$13,$14,$15,now())
     on conflict (id) do nothing`,
    [
      originalJob.id,
      originalJob.type,
      originalJob.environment,
      'queued',
      originalJob.risk_level,
      originalJob.progress_percent,
      originalJob.current_step,
      originalJob.correlation_id,
      {
        ...(originalJob.preview || {}),
        originalStatus: originalJob.status,
        reconstructedAfterDatabaseSwitch: true,
      },
      originalJob.result || {},
      originalJob.error_code || null,
      originalJob.error_message || null,
      originalJob.started_at || null,
      originalJob.completed_at || null,
      originalJob.created_at || new Date(),
    ],
  );
  if (rowCount !== 1) {
    const { rows: [raceWinner] } = await db.query(
      `select id,status,type,environment,correlation_id
       from devops_jobs
       where id=$1 or correlation_id=$2
       limit 1`,
      [originalJob.id, originalJob.correlation_id],
    );
    console.error('Synchronization parent reconstruction race resolved.', {
      candidate,
      existingJob: raceWinner || null,
      activeSoftwareJobs: activeJobs,
    });
    return {
      restored: false,
      jobId: raceWinner?.id || originalJob.id,
      status: raceWinner?.status || 'queued',
      candidate,
      existingJob: raceWinner || null,
      activeJobs,
    };
  }
  return { restored: true, jobId: originalJob.id, status: 'queued', candidate, activeJobs };
}

