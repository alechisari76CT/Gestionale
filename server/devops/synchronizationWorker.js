import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { config } from '../config.js';
import { pool } from '../db.js';
import { previewLocalPublish, publishLocalSoftware } from './localPublishService.js';
import {
  createIncomingArchiveBackup,
  addSynchronizationEvent,
  claimSynchronizationJob,
  ensureSynchronizationJobAfterRestore,
  logPcToServerArchiveJob,
  runVerifiedBackup,
  shouldDeferSynchronizationClaim,
} from './synchronizationService.js';
import { receiveAndDeployPackage, requestPackageUploadTicket } from './packageUploadService.js';
import { createProductionAdapter } from './deployAdapter.js';
import { runDatabaseRestoreJob } from './databaseRestoreService.js';
import { writeDevOpsAudit } from './backupService.js';
import { resolveSynchronizationConfiguration } from './synchronizationConfigurationService.js';
import { withApplicationUploadHeartbeat } from './applicationUploadHeartbeat.js';

const jobId = String(process.argv[2] || '');
const timeoutMs = 20 * 60 * 1000;

const remoteRequest = async (remotePath, options = {}) => {
  const remote = await resolveSynchronizationConfiguration();
  return sendRemoteRequest(remote, remotePath, options);
};

const sendRemoteRequest = (remote, remotePath, { method = 'POST', body = null, headers = {}, binary = true } = {}) => new Promise((resolve, reject) => {
  if (!remote.productionUrl || !remote.uploadSecret) {
    reject(new Error('Sincronizzazione online non configurata.'));
    return;
  }
  const target = new URL(`${remote.productionUrl.replace(/\/$/, '')}${remotePath}`);
  const transport = target.protocol === 'https:' ? https : http;
  const payload = body == null ? null : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  const request = transport.request({
    hostname: target.hostname,
    port: target.port,
    path: `${target.pathname}${target.search}`,
    method,
    headers: {
      'X-DevOps-Upload-Secret': remote.uploadSecret,
      ...(payload && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}),
      ...(payload ? { 'Content-Length': String(payload.length) } : {}),
      ...headers,
    },
    timeout: timeoutMs,
  }, (response) => {
    const chunks = [];
    response.on('data', (chunk) => chunks.push(chunk));
    response.on('end', () => {
      const data = Buffer.concat(chunks);
      if (response.statusCode < 200 || response.statusCode >= 300) {
        let message = 'Richiesta online non riuscita.';
        try { message = JSON.parse(data.toString('utf8')).message || message; } catch {}
        const error = new Error(message);
        error.code = 'SYNC_REMOTE_FAILED';
        reject(error);
        return;
      }
      resolve(binary ? { buffer: data, headers: response.headers, status: response.statusCode } : JSON.parse(data.toString('utf8') || '{}'));
    });
  });
  request.once('error', reject);
  if (payload) request.end(payload);
  else request.end();
});

const checksum = (buffer) => createHash('sha256').update(buffer).digest('hex');

const storeResult = async (job, status, details = {}) => {
  const { rows: [stored] } = await pool.query(
    `update devops_jobs
     set status=$2::varchar,progress_percent=$3,current_step=$4,result=$5::jsonb,
         error_code=$6,error_message=$7,completed_at=now(),updated_at=now()
     where id=$1
       and ($8::boolean=false or status in ('queued','running','rolling_back'))
     returning *`,
    [
      job.id,
      status,
      details.progressPercent ?? 100,
      details.currentStep || (status === 'succeeded' ? 'completed' : 'failed'),
      JSON.stringify(details.result || {}),
      details.errorCode || null,
      details.errorMessage || null,
      shouldDeferSynchronizationClaim(job.type),
    ],
  );
  logPcToServerArchiveJob(
    status === 'succeeded' ? 'JOB SUCCEEDED' : status === 'cancelled' ? 'JOB CANCELLED' : 'JOB FAILED',
    stored,
    { errorCode: stored?.error_code },
  );
  return stored;
};

const activateIncomingArchive = async ({ body, checksumSha256, user, synchronizationJobId }) => {
  const imported = await createIncomingArchiveBackup({ body, checksumSha256, user });
  const { rows: [admin] } = await pool.query(
    "select id,username,display_name,role from users where active and role in ('admin','super_admin') order by id limit 1",
  );
  const actor = admin || user;
  const correlationId = randomUUID();
  const { rows: activeJobs } = await pool.query(
    `select id,type,environment,status,correlation_id
     from devops_jobs
     where environment=$1 and status in ('running','rolling_back')
     order by created_at`,
    [config.appEnvironment],
  );
  console.error('Synchronization restore job creation.', {
    candidate: {
      software: 'restore_database',
      environment: config.appEnvironment,
      status: 'running',
      active: true,
      correlationId,
    },
    parentJobId: synchronizationJobId,
    activeSoftwareJobs: activeJobs.map((job) => ({
      jobId: job.id,
      software: job.type,
      environment: job.environment,
      status: job.status,
      active: true,
      correlationId: job.correlation_id,
    })),
  });
  if (activeJobs.some((job) => job.id !== synchronizationJobId)) {
    const conflict = activeJobs.find((job) => job.id !== synchronizationJobId);
    throw new Error(
      `Creazione restore annullata: job ${conflict.type} ${conflict.id} già attivo in ${conflict.environment}.`,
    );
  }
  if (synchronizationJobId) {
    await pool.query(
      `update devops_jobs
       set status='queued',updated_at=now()
       where id=$1 and status in ('running','rolling_back')`,
      [synchronizationJobId],
    );
  }
  const { rows: [restoreJob] } = await pool.query(
    `insert into devops_jobs
      (type,environment,status,risk_level,user_id,correlation_id,preview,current_step,started_at)
     values ('restore_database',$1,'running','critical',$2,$3,$4,'restore.started',now())
     returning *`,
    [
      config.appEnvironment,
      actor.id,
      correlationId,
      {
        operation: 'restore_database',
        backup: { id: imported.backup.id },
        maintenanceRequested: true,
        source: 'synchronization',
      },
    ],
  );
  const parentPid = Number(process.env.GESTIONALE_SYNC_PARENT_PID || 0);
  if (parentPid > 0) {
    process.kill(parentPid, 'SIGUSR2');
    console.error('Synchronization requested parent pool quiesce.', {
      parentPid,
      restoreJobId: restoreJob.id,
    });
  }
  try {
    await runDatabaseRestoreJob(restoreJob.id, actor);
  } finally {
    if (parentPid > 0) {
      try { process.kill(parentPid, 'SIGUSR1'); } catch {}
      console.error('Synchronization requested parent pool reopen.', {
        parentPid,
        restoreJobId: restoreJob.id,
      });
    }
  }
  const { rows: [final] } = await pool.query('select * from devops_jobs where id=$1', [restoreJob.id]);
  if (!['succeeded'].includes(final?.status)) {
    const error = new Error(final?.error_message || 'Ripristino archivi non completato.');
    error.code = final?.error_code || 'SYNC_ARCHIVE_RESTORE_FAILED';
    throw error;
  }
  return { backupId: imported.backup.id, restoreJobId: restoreJob.id, result: final.result || {} };
}

const restartLocalBackend = async () => {
  if (config.appEnvironment === 'production') return;
  const parentPid = Number(process.env.GESTIONALE_SYNC_PARENT_PID || 0);
  const entry = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server.js');
  setTimeout(() => {
    const child = spawn(process.execPath, [entry], {
      cwd: process.cwd(),
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: process.env,
    });
    child.unref();
  }, 2500);
  if (parentPid > 0) {
    setTimeout(() => {
      try { process.kill(parentPid, 'SIGTERM'); } catch {}
    }, 1000);
  }
};

const run = async () => {
  const { rows: [row] } = await pool.query(
    `select j.*,u.id as actor_id,u.username,u.display_name,u.role
     from devops_jobs j
     join users u on u.id=j.user_id
     where j.id=$1 and j.type like 'sync_%' and j.status='queued'`,
    [jobId],
  );
  if (!row) throw new Error('Sincronizzazione non disponibile.');
  const operation = String(row.type).replace(/^sync_/, '');
  const deferClaimUntilBackup = shouldDeferSynchronizationClaim(row.type);
  let claimed = row;
  let cancellationRequested = false;
  const cancelOnSignal = async (signal) => {
    if (cancellationRequested) return;
    cancellationRequested = true;
    await addSynchronizationEvent(jobId, 'cancelled', 'warning', `Worker interrotto dal segnale ${signal}.`, 100).catch(() => {});
    await storeResult(row, 'cancelled', {
      currentStep: 'cancelled',
      errorCode: 'SYNC_WORKER_CANCELLED',
      errorMessage: `Sincronizzazione annullata dal segnale ${signal}.`,
    }).catch((error) => {
      console.error('JOB CANCELLED persistence failed.', { jobId, error: error.message });
    });
    await pool.end().catch(() => {});
    process.exit(0);
  };
  if (deferClaimUntilBackup) {
    process.once('SIGTERM', () => void cancelOnSignal('SIGTERM'));
    process.once('SIGINT', () => void cancelOnSignal('SIGINT'));
  } else {
    claimed = await claimSynchronizationJob(jobId);
    console.error('Synchronization worker claimed job.', {
      jobId,
      type: row.type,
      environment: row.environment,
      previousStatus: row.status,
      status: claimed.status,
      startedAt: claimed.started_at,
    });
  }
  const user = {
    id: row.actor_id,
    username: row.username,
    display_name: row.display_name,
    role: row.role,
  };
  let result = {};

  try {
    const preventive = await runVerifiedBackup(user);
    await addSynchronizationEvent(jobId, 'backup', 'success', 'Backup automatico creato e verificato con ripristino di prova.', 15);
    if (deferClaimUntilBackup) {
      claimed = await claimSynchronizationJob(jobId);
      console.error('Synchronization worker claimed job after backup.', {
        jobId,
        type: row.type,
        environment: row.environment,
        previousStatus: row.status,
        status: claimed.status,
        startedAt: claimed.started_at,
      });
    }

    if (operation === 'application_pc_to_server') {
      await addSynchronizationEvent(jobId, 'application_prepare', 'info', 'Preparazione versione presente sul PC.', 25);
      const preview = await previewLocalPublish(user, {
        onProgress: (step, message, progress) =>
          addSynchronizationEvent(jobId, `application_${step}`, 'info', message, progress),
      });
      await addSynchronizationEvent(jobId, 'application_upload', 'info', 'Pubblicazione della versione preparata.', 55);
      const deployed = await withApplicationUploadHeartbeat(
        jobId,
        () => publishLocalSoftware(user, preview.previewId, 'PUBBLICA SOFTWARE'),
        { db: pool },
      );
      result = { preventiveBackupId: preventive.backup.id, version: deployed.version, localVersion: preview.localVersion };
    } else if (operation === 'application_server_to_pc') {
      await addSynchronizationEvent(jobId, 'application_download', 'info', 'Preparazione della versione online.', 30);
      const response = await remoteRequest('/api/devops/sync/software-export', {
        body: { publisherId: user.id, publisherName: user.display_name || user.username },
      });
      const remoteManifest = JSON.parse(Buffer.from(String(response.headers['x-sync-manifest'] || ''), 'base64').toString('utf8'));
      const remoteChecksum = String(response.headers['x-sync-checksum'] || '');
      if (checksum(response.buffer) !== remoteChecksum) throw new Error('Il checksum della versione online non è coerente.');
      const ticket = await requestPackageUploadTicket({
        manifest: remoteManifest,
        checksumSha256: remoteChecksum,
        sizeBytes: response.buffer.length,
        publisherId: user.id,
        publisherName: user.display_name || user.username,
      });
      await addSynchronizationEvent(jobId, 'application_install', 'info', 'Aggiornamento della copia locale.', 65);
      const deployed = await receiveAndDeployPackage(ticket.token, response.buffer, {
        preventiveBackup: async () => preventive.backup,
        adapterFactory: (archivePath) => createProductionAdapter({
          uploadedArchivePath: archivePath,
          skipPm2: true,
        }),
      });
      result = { preventiveBackupId: preventive.backup.id, version: deployed.version, restartRequired: true };
      await restartLocalBackend();
    } else if (operation === 'archives_pc_to_server') {
      const { rows: [backupRow] } = await pool.query('select storage_path,file_name,checksum_sha256 from devops_backups where id=$1', [preventive.backup.id]);
      const chunks = [];
      for await (const chunk of createReadStream(backupRow.storage_path)) chunks.push(chunk);
      const archive = Buffer.concat(chunks);
      await addSynchronizationEvent(jobId, 'archive_upload', 'info', 'Trasferimento e validazione degli archivi presenti sul PC.', 40);
      const response = await remoteRequest('/api/devops/sync/archives-import', {
        body: archive,
        headers: {
          'Content-Type': 'application/gzip',
          'X-Sync-Checksum-Sha256': backupRow.checksum_sha256,
          'X-Sync-File-Name': backupRow.file_name,
          'X-Sync-Publisher-Id': user.id,
          'X-Sync-Publisher-Name': encodeURIComponent(user.display_name || user.username),
        },
        binary: false,
      });
      result = { preventiveBackupId: preventive.backup.id, ...response };
    } else if (operation === 'archives_server_to_pc') {
      await addSynchronizationEvent(jobId, 'archive_download', 'info', 'Preparazione e download degli archivi online.', 35);
      const response = await remoteRequest('/api/devops/sync/archives-export', {
        body: { publisherId: user.id, publisherName: user.display_name || user.username },
      });
      const remoteChecksum = String(response.headers['x-sync-checksum'] || '');
      if (checksum(response.buffer) !== remoteChecksum) throw new Error('Il checksum degli archivi online non è coerente.');
      await addSynchronizationEvent(jobId, 'archive_restore', 'info', 'Importazione controllata degli archivi sul PC.', 65);
      const restored = await activateIncomingArchive({
        body: response.buffer,
        checksumSha256: remoteChecksum,
        user,
        synchronizationJobId: jobId,
      });
      await ensureSynchronizationJobAfterRestore(row);
      result = { preventiveBackupId: preventive.backup.id, ...restored };
    } else {
      throw new Error('Operazione di sincronizzazione non supportata.');
    }

    await addSynchronizationEvent(jobId, 'completed', 'success', 'Sincronizzazione completata e verificata.', 100);
    const stored = await storeResult(row, 'succeeded', { result });
    if (deferClaimUntilBackup && !stored) {
      throw new Error(`Job ${jobId} non aggiornabile allo stato succeeded.`);
    }
    const successAudit = writeDevOpsAudit({
      correlationId: row.correlation_id,
      operation: 'synchronization.succeeded',
      userId: operation === 'archives_server_to_pc' ? null : user.id,
      status: 'success',
      message: 'Sincronizzazione completata.',
      riskOperation: operation.startsWith('application') ? 'deploy.publish' : 'database.restore',
      metadata: { jobId, operation, result },
    });
    if (deferClaimUntilBackup) await successAudit.catch((auditError) => {
      console.error('PC to Server success audit failed.', {
        jobId,
        correlationId: row.correlation_id,
        error: auditError.message,
      });
    });
    else await successAudit;
  } catch (error) {
    const parentRecovery = operation === 'archives_server_to_pc' ? await ensureSynchronizationJobAfterRestore(row).catch((recoveryError) => {
      console.error('Ripristino job padre sincronizzazione fallito.', {
        jobId: row.id,
        code: recoveryError.code || 'SYNC_PARENT_RESTORE_FAILED',
        message: recoveryError.message,
      });
      return null;
    }) : null;
    if (parentRecovery?.restored) {
      await addSynchronizationEvent(
        jobId,
        'parent_job_recovered',
        'warning',
        `Job sincronizzazione ${jobId} ricostruito dopo il cambio database.`,
        95,
      ).catch(() => {});
    }
    await addSynchronizationEvent(jobId, 'failed', 'error', error.message || 'Sincronizzazione fallita.', 100).catch(() => {});
    try {
      const stored = await storeResult(row, 'failed', {
        errorCode: error.code || 'SYNC_FAILED',
        errorMessage: error.message || 'Sincronizzazione fallita.',
      });
      if (deferClaimUntilBackup && !stored) {
        throw new Error(`Job ${jobId} non aggiornabile allo stato failed.`);
      }
    } catch (finalizationError) {
      console.error('JOB FAILED persistence failed.', {
        jobId,
        error: finalizationError.message,
        originalError: error.message,
      });
      if (deferClaimUntilBackup) {
        await pool.query(
          `update devops_jobs
           set status='failed',current_step='failed',error_code=$2,error_message=$3,
               completed_at=now(),updated_at=now()
           where id=$1 and status in ('queued','running','rolling_back')`,
          [jobId, error.code || 'SYNC_FAILED', error.message || 'Sincronizzazione fallita.'],
        );
      }
    }
    await writeDevOpsAudit({
      correlationId: row.correlation_id,
      operation: 'synchronization.failed',
      userId: operation === 'archives_server_to_pc' ? null : user.id,
      status: 'error',
      message: error.message || 'Sincronizzazione fallita.',
      riskOperation: operation.startsWith('application') ? 'deploy.publish' : 'database.restore',
      metadata: { jobId, operation, code: error.code || 'SYNC_FAILED' },
    }).catch(() => {});
  } finally {
    await pool.end().catch(() => {});
  }
};

run().catch(async (error) => {
  console.error('Worker sincronizzazione non avviato.', error.message);
  if (jobId) {
    const failedResult = await pool.query(
      `update devops_jobs
       set status='failed',error_code='SYNC_WORKER_NOT_STARTED',
           error_message=$2,completed_at=now(),updated_at=now()
       where id=$1 and status='queued'
       returning *`,
      [jobId, error.message],
    ).catch(() => ({ rows: [] }));
    logPcToServerArchiveJob('JOB FAILED', failedResult.rows[0], { reason: 'worker_not_started' });
  }
  await pool.end().catch(() => {});
});

