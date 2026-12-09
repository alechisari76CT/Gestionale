import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { pool } from '../db.js';
import { createPreventiveRestoreBackup, listBackups, writeDevOpsAudit } from './backupService.js';
import {
  createProductionRestoreAdapter,
  getApplicationDataCounts,
} from './databaseRestoreAdapter.js';
import {
  activateMaintenance,
  deactivateMaintenance,
  getActiveMaintenance,
} from './maintenanceService.js';
import {
  ConfirmationServiceError,
  consumeOneTimeChallenge,
  createOneTimeChallenge,
} from './operationConfirmationService.js';
import {
  protectEnvironment,
  restoreProtectedEnvironment,
  verifyProtectedEnvironment,
} from './environmentProtectionService.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RESTORE_STEPS = [
  ['restore.preview', 0, 'Backup e prerequisiti verificati.'],
  ['restore.started', 5, 'Restore archivi avviato.'],
  ['restore.backup_created', 15, 'Backup preventivo creato.'],
  ['restore.temp_restore', 35, 'Backup ripristinato nel database temporaneo.'],
  ['restore.validation', 55, 'Schema, consistenza e conteggi validati.'],
  ['restore.switch', 72, 'Switch controllato al database validato.'],
  ['restore.health', 90, 'Health check database/applicazione.'],
  ['restore.succeeded', 100, 'Restore completato.'],
];

export class DatabaseRestoreError extends Error {
  constructor(message, statusCode = 500, code = 'RESTORE_ERROR') {
    super(message);
    this.name = 'DatabaseRestoreError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const publicJob = (row) => ({
  id: row.id,
  type: row.type,
  environment: row.environment,
  releaseId: row.release_id,
  status: row.status,
  riskLevel: row.risk_level,
  progressPercent: row.progress_percent,
  currentStep: row.current_step,
  preview: row.preview || {},
  result: row.result || {},
  errorCode: row.error_code,
  errorMessage: row.error_message,
  user: row.user_name || null,
  startedAt: row.started_at,
  completedAt: row.completed_at,
  createdAt: row.created_at,
});

const jobSelect = `
  select j.*,coalesce(u.display_name,u.username) as user_name
  from devops_jobs j
  left join users u on u.id=j.user_id`;

const addEvent = async (jobId, step, level, message, progressPercent) => {
  await pool.query(
    `insert into devops_job_events(job_id,step,level,message,progress_percent)
     values ($1,$2,$3,$4,$5)`,
    [jobId, step, level, message, progressPercent],
  );
  await pool.query(
    `update devops_jobs set current_step=$2,progress_percent=$3,updated_at=now() where id=$1`,
    [jobId, step, progressPercent],
  );
};

const setJobStatus = async (jobId, status, details = {}) => {
  console.error('Restore job state change.', {
    jobId,
    to: status,
    errorCode: details.errorCode || null,
  });
  await pool.query(
    `update devops_jobs
     set status=$2::varchar,error_code=$3,error_message=$4,result=result||$5::jsonb,
         started_at=case when $2::varchar='running' and started_at is null then now() else started_at end,
         completed_at=case when $2::varchar in ('succeeded','failed','rolled_back','cancelled') then now() else completed_at end,
         updated_at=now()
     where id=$1`,
    [jobId, status, details.errorCode || null, details.errorMessage || null, JSON.stringify(details.result || {})],
  );
};

const logRestoreStep = (jobId, phase, step, detail = {}) => {
  console.error('Restore step transition.', { jobId, phase, step, ...detail });
};

export const isRestoreBackupEligible = (backup) =>
  backup?.status === 'completed'
  && backup?.integrity_status === 'valid'
  && backup?.restore_test_status === 'passed'
  && ['pass', 'pass_with_warning'].includes(backup?.restore_confidence);

const getEligibleBackup = async (backupId) => {
  if (!UUID_PATTERN.test(backupId)) throw new DatabaseRestoreError('Backup non valido.', 400, 'RESTORE_BACKUP_ID_INVALID');
  const { rows: [backup] } = await pool.query('select * from devops_backups where id=$1', [backupId]);
  if (!backup) throw new DatabaseRestoreError('Backup non trovato.', 404, 'RESTORE_BACKUP_NOT_FOUND');
  if (!isRestoreBackupEligible(backup)) {
    throw new DatabaseRestoreError(
      'Il backup non soddisfa i prerequisiti: completed, valid, restore test passed e confidence pass/pass_with_warning.',
      409,
      'RESTORE_BACKUP_NOT_ELIGIBLE',
    );
  }
  return backup;
};

export async function listEligibleRestoreBackups() {
  const backups = await listBackups();
  return backups.filter((backup) =>
    backup.status === 'completed'
    && backup.integrityStatus === 'valid'
    && backup.restoreTestStatus === 'passed'
    && ['pass', 'pass_with_warning'].includes(backup.restoreConfidence));
}

export async function previewDatabaseRestore(user, backupId) {
  const backup = await getEligibleBackup(backupId);
  const { rows: [latestTest] } = await pool.query(
    `select duration_ms,checks,tables_count,database_size_bytes
     from devops_restore_tests
     where backup_id=$1 and status='passed'
     order by completed_at desc limit 1`,
    [backupId],
  );
  const databaseName = new URL(config.databaseUrl).pathname.replace(/^\//, '');
  const preview = {
    operation: 'restore_database',
    backup: {
      id: backup.id,
      fileName: backup.file_name,
      createdAt: backup.created_at,
      sizeBytes: Number(backup.size_bytes),
      checksumSha256: backup.checksum_sha256,
      restoreTestStatus: backup.restore_test_status,
      confidence: backup.restore_confidence,
    },
    environment: config.appEnvironment,
    databaseDestination: databaseName,
    preventiveBackup: 'Pre-restore creato automaticamente prima del restore',
    estimatedDurationSeconds: latestTest?.duration_ms
      ? Math.max(60, Math.ceil((Number(latestTest.duration_ms) * 2) / 1000))
      : 300,
    dataImpact: 'Il database verrà sostituito con lo snapshot selezionato.',
    softwareImpact: 'Nessuna modifica al software.',
    availabilityImpact: 'Maintenance Mode obbligatoria e switch controllato.',
    databaseModification: true,
    steps: RESTORE_STEPS.map(([step, progress, label]) => ({ step, progress, label })),
    validation: {
      tablesCount: latestTest?.tables_count || null,
      databaseSizeBytes: latestTest?.database_size_bytes ? Number(latestTest.database_size_bytes) : null,
      confidence: backup.restore_confidence,
    },
  };
  const correlationId = randomUUID();
  await pool.query(
    `update devops_jobs set status='cancelled',completed_at=now(),updated_at=now()
     where environment=$1 and user_id=$2 and type='restore_database' and status='queued'`,
    [config.appEnvironment, user.id],
  );
  const { rows: [job] } = await pool.query(
    `insert into devops_jobs
      (type,environment,status,risk_level,user_id,correlation_id,preview,current_step)
     values ('restore_database',$1,'queued','critical',$2,$3,$4,'restore.preview')
     returning *`,
    [config.appEnvironment, user.id, correlationId, preview],
  );
  await addEvent(job.id, 'restore.preview', 'info', 'Anteprima restore archivi creata. Nessun dato modificato.', 0);
  await writeDevOpsAudit({
    correlationId,
    operation: 'restore.preview',
    backupId,
    userId: user.id,
    status: 'success',
    message: 'Anteprima restore database creata.',
    riskOperation: 'database.restore',
    metadata: {
      jobId: job.id,
      backupId,
      environment: config.appEnvironment,
      restoreTestStatus: backup.restore_test_status,
      confidence: backup.restore_confidence,
    },
  });
  return publicJob(job);
}

export async function createDatabaseRestoreChallenge(user, jobId, password) {
  if (user?.role !== 'super_admin') throw new DatabaseRestoreError('Restore consentito esclusivamente a super_admin.', 403, 'SUPER_ADMIN_REQUIRED');
  if (!UUID_PATTERN.test(jobId)) throw new DatabaseRestoreError('Job restore non valido.', 400, 'RESTORE_JOB_ID_INVALID');
  const { rows: [job] } = await pool.query('select * from devops_jobs where id=$1 and type=\'restore_database\'', [jobId]);
  if (!job || job.status !== 'queued') throw new DatabaseRestoreError('Preview restore non disponibile.', 409, 'RESTORE_PREVIEW_INVALID');
  try {
    return await createOneTimeChallenge(user, {
      operation: 'restore_database',
      targetType: 'job',
      targetId: jobId,
      password,
      passwordErrorCode: 'RESTORE_PASSWORD_INVALID',
    });
  } catch (error) {
    if (error instanceof ConfirmationServiceError) throw new DatabaseRestoreError(error.message, error.statusCode, error.code);
    throw error;
  }
}

const reconcileControlState = async (state, { maintenanceActive }) => {
  const { rows: [admin] } = await pool.query("select id from users where active and role in ('admin','super_admin') order by case role when 'super_admin' then 0 else 1 end limit 1");
  const client = await pool.connect();
  await client.query('begin');
  try {
    await client.query('update devops_maintenance set active=false,deactivated_at=coalesce(deactivated_at,now()),updated_at=now() where environment=$1 and active', [config.appEnvironment]);
    for (const backup of state.backups) {
      await client.query(
        `insert into devops_backups
          (id,file_name,storage_path,environment,database_name,backup_type,format,compression,size_bytes,checksum_sha256,
           integrity_status,integrity_checked_at,is_protected,restore_test_status,restore_tested_at,restore_confidence,
           status,error_message,created_by,created_at,completed_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,null,$19,$20)
         on conflict (id) do update set
           size_bytes=excluded.size_bytes,checksum_sha256=excluded.checksum_sha256,
           integrity_status=excluded.integrity_status,status=excluded.status,completed_at=excluded.completed_at`,
        [
          backup.id, backup.file_name, backup.storage_path, backup.environment, backup.database_name, backup.backup_type,
          backup.format, backup.compression, backup.size_bytes, backup.checksum_sha256, backup.integrity_status,
          backup.integrity_checked_at, backup.is_protected, backup.restore_test_status, backup.restore_tested_at,
          backup.restore_confidence, backup.status, backup.error_message, backup.created_at, backup.completed_at,
        ],
      );
    }
    for (const release of state.releases) {
      await client.query(
        `insert into devops_releases
          (id,environment,version,commit_sha,short_commit,branch,tag,author_name,commit_message,committed_at,
           build_date,artifact_fingerprint,source,is_current,working_tree_clean,notes,discovered_by,discovered_at,updated_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,null,$17,$18)
         on conflict (id) do update set is_current=excluded.is_current,updated_at=now()`,
        [
          release.id, release.environment, release.version, release.commit_sha, release.short_commit, release.branch,
          release.tag, release.author_name, release.commit_message, release.committed_at, release.build_date,
          release.artifact_fingerprint, release.source, release.is_current, release.working_tree_clean, release.notes,
          release.discovered_at, release.updated_at,
        ],
      );
    }
    const job = state.job;
    const { rows: activeJobs } = await client.query(
      `select id,type,environment,status,correlation_id
       from devops_jobs
       where environment=$1 and status in ('running','rolling_back') and id<>$2
       order by created_at`,
      [job.environment, job.id],
    );
    console.error('Restore control-state reconciliation.', {
      candidate: {
        jobId: job.id,
        software: job.type,
        environment: job.environment,
        status: activeJobs.length ? 'queued' : job.status,
        active: !activeJobs.length,
        correlationId: job.correlation_id,
      },
      activeSoftwareJobs: activeJobs.map((activeJob) => ({
        jobId: activeJob.id,
        software: activeJob.type,
        environment: activeJob.environment,
        status: activeJob.status,
        active: true,
        correlationId: activeJob.correlation_id,
      })),
    });
    if (activeJobs.length > 0) {
      throw new DatabaseRestoreError(
        `Stato controllo non valido: ${activeJobs.length} job attivi prima del reconcile; ${activeJobs.map((entry) => `${entry.type}:${entry.id}`).join(', ')}`,
        409,
        'RESTORE_ACTIVE_JOB_CONFLICT',
      );
    }
    await client.query('delete from devops_job_events where job_id=$1', [job.id]);
    await client.query(
      `insert into devops_jobs
        (id,type,environment,release_id,previous_release_id,status,risk_level,progress_percent,current_step,user_id,
         maintenance_id,correlation_id,preview,result,error_code,error_message,started_at,completed_at,created_at,updated_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,null,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       on conflict (id) do update set
         status=excluded.status,risk_level=excluded.risk_level,progress_percent=excluded.progress_percent,
         current_step=excluded.current_step,preview=excluded.preview,result=excluded.result,
         error_code=excluded.error_code,error_message=excluded.error_message,updated_at=now()`,
      [
        job.id, job.type, job.environment, job.release_id, job.previous_release_id,
        activeJobs.length ? 'queued' : job.status, job.risk_level,
        job.progress_percent, job.current_step, null, job.correlation_id, job.preview, job.result, job.error_code,
        job.error_message, job.started_at, job.completed_at, job.created_at, job.updated_at,
      ],
    );
    for (const event of state.events) {
      await client.query(
        `insert into devops_job_events(job_id,step,level,message,progress_percent,created_at)
         values ($1,$2,$3,$4,$5,$6)`,
        [job.id, event.step, event.level, event.message, event.progress_percent, event.created_at],
      );
    }
    if (maintenanceActive && admin?.id) {
      await client.query(
        `insert into devops_maintenance
          (environment,active,reason,operation_type,operation_id,activated_by,correlation_id)
         values ($1,true,$2,'restore_database',$3,$4,$5)`,
        [
          config.appEnvironment,
          `Restore archivi in corso per ${state.actor.name}.`,
          job.id,
          admin.id,
          job.correlation_id,
        ],
      );
    }
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
};

const finalizeRestoreAudit = async ({ job, user, backup, preventiveBackup, status, result, validation }) => {
  await writeDevOpsAudit({
    correlationId: job.correlation_id,
    operation: `restore.${status}`,
    backupId: backup.id,
    userId: null,
    status: status === 'succeeded' || status === 'auto_recovered' ? 'success' : 'error',
    message: status === 'succeeded'
      ? 'Restore archivi completato.'
      : status === 'auto_recovered'
        ? 'Restore fallito; backup preventivo ripristinato automaticamente.'
        : 'Restore archivi non riuscito.',
    riskOperation: 'database.restore',
    metadata: {
      actorId: user.id,
      actorName: user.display_name || user.username,
      jobId: job.id,
      backupId: backup.id,
      preventiveBackupId: preventiveBackup?.id || null,
      environment: config.appEnvironment,
      restoreTestStatus: backup.restore_test_status,
      confidence: backup.restore_confidence,
      maintenanceMode: true,
      healthResult: result?.health || null,
      validation,
      durationMs: job.started_at ? Date.now() - new Date(job.started_at).getTime() : null,
    },
  });
};

export async function runDatabaseRestoreJob(jobId, user, dependencies = {}) {
  const adapterFactory = dependencies.adapterFactory || createProductionRestoreAdapter;
  const preventiveBackupFactory = dependencies.preventiveBackupFactory || (() => createPreventiveRestoreBackup(user));
  const { rows: [job] } = await pool.query('select * from devops_jobs where id=$1', [jobId]);
  if (!job || job.type !== 'restore_database' || job.status !== 'running') {
    throw new DatabaseRestoreError('Job restore non eseguibile.', 409, 'RESTORE_JOB_STATE_INVALID');
  }
  const backup = await getEligibleBackup(job.preview.backup?.id);
  const startedAt = Date.now();
  let adapter;
  let stage;
  let preventiveBackup;
  let controlState;
  let switched = false;
  let maintenanceActivated = false;
  let validation;
  let environmentProtection;
  try {
    logRestoreStep(jobId, 'enter', 'configuration_guard');
    environmentProtection = await protectEnvironment(process.cwd(), jobId);
    await addEvent(
      jobId,
      'configuration_guard',
      'success',
      'Configurazione destinazione protetta prima del ripristino archivi.',
      4,
    );
    logRestoreStep(jobId, 'exit', 'configuration_guard');
    logRestoreStep(jobId, 'enter', 'restore.started');
    await addEvent(jobId, 'restore.started', 'info', 'Restore archivi avviato. Il database corrente non viene ancora modificato.', 5);
    const activeMaintenance = await getActiveMaintenance();
    if (!activeMaintenance.active) {
      await activateMaintenance(user, {
        reason: `Restore archivi da backup ${backup.id.slice(0, 8)}`,
        operationType: 'restore_database',
        operationId: jobId,
        confirmation: 'ATTIVA MANUTENZIONE',
      });
      maintenanceActivated = true;
    }
    logRestoreStep(jobId, 'exit', 'maintenance_activate', {
      maintenanceActivated,
      alreadyActive: activeMaintenance.active,
    });
    logRestoreStep(jobId, 'enter', 'restore.backup_created');
    preventiveBackup = await preventiveBackupFactory();
    await addEvent(jobId, 'restore.backup_created', 'success', 'Backup preventivo creato e verificato.', 15);
    logRestoreStep(jobId, 'exit', 'restore.backup_created', { backupId: preventiveBackup.id });
    adapter = await adapterFactory();
    logRestoreStep(jobId, 'enter', 'restore.temp_restore');
    stage = await adapter.prepareStage(jobId, backup);
    await addEvent(jobId, 'restore.temp_restore', 'success', 'Restore completato nel database temporaneo.', 35);
    logRestoreStep(jobId, 'exit', 'restore.temp_restore', { stageName: stage.stageName });
    logRestoreStep(jobId, 'enter', 'restore.validation');
    validation = await adapter.validateStage(stage.stageName);
    await addEvent(jobId, 'restore.validation', 'success', 'Schema, foreign key, tabelle e conteggi temporanei validati.', 55);
    logRestoreStep(jobId, 'exit', 'restore.validation', { confidence: validation?.confidence });
    const selectedBackupRow = await pool.query('select * from devops_backups where id=$1', [backup.id]);
    const preventiveBackupRow = await pool.query('select * from devops_backups where id=$1', [preventiveBackup.id]);
    const [events, releases, currentJob] = await Promise.all([
      pool.query('select step,level,message,progress_percent,created_at from devops_job_events where job_id=$1 order by id', [jobId]),
      pool.query('select * from devops_releases where environment=$1', [config.appEnvironment]),
      pool.query('select * from devops_jobs where id=$1', [jobId]),
    ]);
    controlState = {
      job: currentJob.rows[0],
      events: events.rows,
      backups: [selectedBackupRow.rows[0], preventiveBackupRow.rows[0]].filter(Boolean),
      releases: releases.rows,
      actor: { id: user.id, name: user.display_name || user.username },
    };
    logRestoreStep(jobId, 'enter', 'restore.switch');
    const switchResult = await adapter.switchDatabase(stage.stageName, jobId);
    logRestoreStep(jobId, 'exit', 'restore.switch', switchResult);
    switched = true;
    controlState.events.push({
      step: 'restore.switch',
      level: 'success',
      message: 'Switch controllato completato; release software invariata.',
      progress_percent: 72,
      created_at: new Date(),
    });
    await reconcileControlState(controlState, { maintenanceActive: true });
    logRestoreStep(jobId, 'enter', 'restore.health');
    let health;
    try {
      health = await adapter.healthCheck();
    } catch (healthError) {
      controlState.events.push({
        step: 'health_failed',
        level: 'error',
        message: 'Health check post-switch fallito.',
        progress_percent: 90,
        created_at: new Date(),
      });
      throw healthError;
    }
    logRestoreStep(jobId, 'exit', 'restore.health', health);
    await addEvent(jobId, 'restore.health', 'success', 'Health check post-switch superato.', 90);
    await verifyProtectedEnvironment(environmentProtection);
    const counts = await getApplicationDataCounts();
    await setJobStatus(jobId, 'succeeded', {
      result: {
        health,
        validation,
        switch: switchResult,
        counts,
        preventiveBackupId: preventiveBackup.id,
        databaseReport: 'DATABASE RIPRISTINATO E VALIDATO',
      },
    });
    logRestoreStep(jobId, 'enter', 'maintenance_deactivate');
    await deactivateMaintenance(user, { confirmation: 'DISATTIVA MANUTENZIONE' }).catch(async () => {
      await pool.query('update devops_maintenance set active=false,deactivated_at=now(),updated_at=now() where environment=$1 and active', [config.appEnvironment]);
    });
    logRestoreStep(jobId, 'exit', 'maintenance_deactivate');
    await addEvent(jobId, 'restore.succeeded', 'success', 'Restore archivi completato.', 100);
    await finalizeRestoreAudit({ job: controlState.job, user, backup, preventiveBackup, status: 'succeeded', result: { health }, validation });
  } catch (error) {
    if (environmentProtection) {
      try {
        await restoreProtectedEnvironment(environmentProtection);
        await addEvent(
          jobId,
          'configuration_guard',
          'success',
          'Configurazione destinazione precedente ripristinata.',
          96,
        ).catch(() => {});
      } catch (configurationError) {
        await addEvent(
          jobId,
          'configuration_guard',
          'error',
          `Ripristino configurazione non completato: ${configurationError.message}`,
          96,
        ).catch(() => {});
      }
    }
    let finalStatus = 'failed';
    let recovery;
    if (switched || error.switchCompleted) {
      if (error.switchCompleted && !controlState.events.some((event) => event.step === 'restore.switch')) {
        controlState.events.push({
          step: 'restore.switch',
          level: 'error',
          message: 'Switch fallito dopo attivazione parziale.',
          progress_percent: 72,
          created_at: new Date(),
        });
      }
      try {
        await adapter.prepareRecovery(preventiveBackup, jobId).then(async (prepared) => {
          recovery = await adapter.switchToRecovery(prepared.recoveryStage, jobId);
        });
        await reconcileControlState(controlState, { maintenanceActive: true });
        const health = await adapter.healthCheck();
        recovery = { ...recovery, health };
        finalStatus = 'rolled_back';
        await setJobStatus(jobId, 'rolled_back', {
          errorCode: error.code || 'RESTORE_FAILED',
          errorMessage: 'Restore fallito; backup preventivo ripristinato automaticamente.',
          result: { recovery, preventiveBackupId: preventiveBackup.id, databaseReport: 'BACKUP PREVENTIVO RIPRISTINATO' },
        });
        await addEvent(jobId, 'restore.auto_recovered', 'success', 'Backup preventivo ripristinato e health check superato. Maintenance Mode resta attiva.', 100);
        await finalizeRestoreAudit({ job: controlState?.job || job, user, backup, preventiveBackup, status: 'auto_recovered', result: { health }, validation });
      } catch (recoveryError) {
        await setJobStatus(jobId, 'failed', {
          errorCode: recoveryError.code || error.code || 'RESTORE_RECOVERY_FAILED',
          errorMessage: 'Restore e auto recovery non completati. Maintenance Mode conservata.',
          result: { recoveryAttempted: true, preventiveBackupId: preventiveBackup?.id || null },
        });
        await addEvent(jobId, 'restore.failed', 'error', 'Restore o auto recovery non riuscito. Richiesto intervento amministratore.', 100);
        await finalizeRestoreAudit({ job: controlState?.job || job, user, backup, preventiveBackup, status: 'failed', result: {}, validation });
      }
    } else {
      await setJobStatus(jobId, 'failed', {
        errorCode: error.code || 'RESTORE_FAILED',
        errorMessage: error.message || 'Restore archivi non riuscito.',
        result: { preventiveBackupId: preventiveBackup?.id || null },
      });
      await addEvent(jobId, 'restore.failed', 'error', 'Restore interrotto prima dello switch. Database produzione invariato.', 100);
      await finalizeRestoreAudit({ job, user, backup, preventiveBackup, status: 'failed', result: {}, validation });
    }
    if (maintenanceActivated && (!switched || finalStatus === 'rolled_back')) {
      logRestoreStep(jobId, 'enter', 'maintenance_recovery_deactivate', {
        switched,
        finalStatus,
      });
      try {
        await deactivateMaintenance(user, { confirmation: 'DISATTIVA MANUTENZIONE' });
      } catch (maintenanceError) {
        await pool.query(
          `update devops_maintenance
           set active=false,deactivated_by=$2,deactivated_at=now(),updated_at=now()
           where environment=$1 and active and operation_type='restore_database'`,
          [config.appEnvironment, user.id],
        ).catch(() => {});
        console.error('Disattivazione manutenzione recovery fallback.', {
          jobId,
          error: maintenanceError.message,
        });
      }
      logRestoreStep(jobId, 'exit', 'maintenance_recovery_deactivate', { finalStatus });
    }
  } finally {
    if (!switched && stage?.stageName) {
      await adapter?.cleanupFailed?.(stage.stageName).catch(() => {});
    }
  }
}

export async function executeDatabaseRestore(user, jobId, payload) {
  if (user?.role !== 'super_admin') throw new DatabaseRestoreError('Restore consentito esclusivamente a super_admin.', 403, 'SUPER_ADMIN_REQUIRED');
  if (payload?.confirmation !== 'RIPRISTINA ARCHIVI'
    || payload?.understandReplacement !== true
    || payload?.understandBackup !== true
    || payload?.understandMaintenance !== true) {
    throw new DatabaseRestoreError('Conferme restore incomplete.', 422, 'RESTORE_CONFIRMATION_INVALID');
  }
  const { rows: [job] } = await pool.query('select * from devops_jobs where id=$1 and type=\'restore_database\'', [jobId]);
  if (!job || job.status !== 'queued') throw new DatabaseRestoreError('Job restore non eseguibile.', 409, 'RESTORE_JOB_STATE_INVALID');
  const { rows: [active] } = await pool.query(
    `select id from devops_jobs where environment=$1 and id<>$2 and status in ('running','rolling_back') limit 1`,
    [config.appEnvironment, jobId],
  );
  if (active) throw new DatabaseRestoreError('È già in corso un job DevOps per questo ambiente.', 409, 'RESTORE_JOB_CONFLICT');
  try {
    await consumeOneTimeChallenge(user, {
      operation: 'restore_database',
      targetId: jobId,
      challenge: payload.challenge,
      errorCode: 'RESTORE_CHALLENGE_INVALID',
    });
  } catch (error) {
    if (error instanceof ConfirmationServiceError) throw new DatabaseRestoreError(error.message, error.statusCode, error.code);
    throw error;
  }
  let claimed;
  try {
    const result = await pool.query(
      `update devops_jobs set status='running',started_at=now(),updated_at=now()
       where id=$1 and user_id=$2 and status='queued'
       returning *`,
      [jobId, user.id],
    );
    claimed = result.rows[0];
  } catch (error) {
    if (error.code === '23505') throw new DatabaseRestoreError('È già in corso un’operazione DevOps.', 409, 'RESTORE_JOB_CONFLICT');
    throw error;
  }
  if (!claimed) throw new DatabaseRestoreError('Job restore non più disponibile.', 409, 'RESTORE_JOB_STATE_INVALID');
  await writeDevOpsAudit({
    correlationId: claimed.correlation_id,
    operation: 'restore.started',
    backupId: claimed.preview?.backup?.id,
    userId: user.id,
    status: 'started',
    message: 'Restore archivi avviato.',
    riskOperation: 'database.restore',
    metadata: { jobId, backupId: claimed.preview?.backup?.id, maintenanceMode: true, database: 'non modificato prima dello switch' },
  });
  void runDatabaseRestoreJob(jobId, user);
  return { job: publicJob(claimed) };
}

export async function recoverInterruptedDatabaseRestoreJobs() {
  const { rows } = await pool.query(
    `update devops_jobs
     set status='failed',error_code='RESTORE_SERVER_RESTARTED',
         error_message='Restore interrotto dal riavvio. Maintenance Mode deve restare attiva.',
         completed_at=now(),updated_at=now()
     where type='restore_database' and status in ('running','rolling_back')
     returning *`
  );
  const recoveredIds = rows.map((row) => row.id);
  if (recoveredIds.length) {
    await pool.query(
      `update devops_maintenance
       set active=false,deactivated_at=now(),updated_at=now()
       where active and operation_type='restore_database' and operation_id=any($1::uuid[])`,
      [recoveredIds],
    );
  }
  console.error('Interrupted restore jobs recovered.', {
    jobIds: recoveredIds,
    maintenanceDeactivated: recoveredIds.length,
  });
  const { rows: orphanedMaintenance } = await pool.query(
    `update devops_maintenance m
     set active=false,deactivated_at=now(),updated_at=now()
     where m.active
       and m.operation_type='restore_database'
       and not exists (
         select 1 from devops_jobs j
         where j.id=m.operation_id
           and j.status in ('running','rolling_back')
       )
     returning id,operation_id`,
  );
  if (orphanedMaintenance.length) {
    console.error('Orphaned restore maintenance deactivated.', {
      count: orphanedMaintenance.length,
      maintenance: orphanedMaintenance,
    });
  }
  return rows.length;
}
