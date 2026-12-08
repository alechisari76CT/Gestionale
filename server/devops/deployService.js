import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { pool } from '../db.js';
import { activateMaintenance, deactivateMaintenance, getActiveMaintenance } from './maintenanceService.js';
import { writeDevOpsAudit } from './backupService.js';
import { createProductionAdapter } from './deployAdapter.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DEPLOY_STEPS = Object.freeze([
  ['validate_release', 5, 'Release selezionata verificata.'],
  ['snapshot_release', 15, 'Snapshot software corrente creato.'],
  ['prepare_release', 25, 'Release isolata preparata.'],
  ['install_dependencies', 40, 'Dipendenze release verificate.'],
  ['build_and_test', 60, 'Build e test superati.'],
  ['activate_release', 72, 'Release verificata attivata.'],
  ['reload_pm2', 82, 'PM2 ricaricato.'],
  ['health_check', 92, 'Health check superato.'],
  ['finalize', 100, 'Deploy completato.'],
]);

export class DeployServiceError extends Error {
  constructor(message, statusCode = 500, code = 'DEPLOY_ERROR') {
    super(message);
    this.name = 'DeployServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const publicEvent = (row) => ({
  id: row.id,
  step: row.step,
  level: row.level,
  message: row.message,
  progressPercent: row.progress_percent,
  createdAt: row.created_at,
});

const publicJob = (row) => ({
  id: row.id,
  type: row.type,
  environment: row.environment,
  releaseId: row.release_id,
  previousReleaseId: row.previous_release_id,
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
    `update devops_jobs
     set current_step=$2,progress_percent=$3,updated_at=now()
     where id=$1`,
    [jobId, step, progressPercent],
  );
};

const captureDataInvariants = async () => {
  const { rows: [counts] } = await pool.query(
    `select
      (select count(*)::int from users) users_count,
      (select count(*)::int from workspace_data) workspace_data_count,
      (select count(*)::int from configurable_product_families) product_families_count,
      (select count(*)::int from configurable_orders) orders_count`
  );
  return counts;
};

export async function listDeployJobs() {
  const { rows } = await pool.query(
    `${jobSelect}
     where j.environment=$1
     order by j.created_at desc
     limit 30`,
    [config.appEnvironment],
  );
  return rows.map(publicJob);
}

export async function getDeployJob(jobId) {
  if (!UUID_PATTERN.test(jobId)) throw new DeployServiceError('ID job non valido.', 400, 'DEPLOY_JOB_ID_INVALID');
  const { rows: [row] } = await pool.query(`${jobSelect} where j.id=$1`, [jobId]);
  if (!row) throw new DeployServiceError('Job deploy non trovato.', 404, 'DEPLOY_JOB_NOT_FOUND');
  return publicJob(row);
}

export async function getDeployJobEvents(jobId) {
  await getDeployJob(jobId);
  const { rows } = await pool.query(
    'select * from devops_job_events where job_id=$1 order by created_at,id',
    [jobId],
  );
  return rows.map(publicEvent);
}

const getReleaseForPreview = async (releaseId) => {
  if (!UUID_PATTERN.test(releaseId)) throw new DeployServiceError('Release non valida.', 400, 'DEPLOY_RELEASE_ID_INVALID');
  const { rows: [release] } = await pool.query(
    'select * from devops_releases where id=$1 and environment=$2',
    [releaseId, config.appEnvironment],
  );
  if (!release) throw new DeployServiceError('Release software non inventariata.', 404, 'DEPLOY_RELEASE_NOT_FOUND');
  const { rows: [previous] } = await pool.query(
    'select * from devops_releases where environment=$1 and is_current limit 1',
    [config.appEnvironment],
  );
  return { release, previous };
};

export async function previewDeploy(user, releaseId, maintenance = false) {
  return previewSoftwareTransition(user, releaseId, {
    type: 'deploy_software',
    riskLevel: 'caution',
    maintenanceRequested: Boolean(maintenance),
    riskOperation: 'deploy.publish',
  });
}

export async function previewSoftwareTransition(user, releaseId, options) {
  const { release, previous } = await getReleaseForPreview(releaseId);
  const maintenance = options.maintenanceRequested === true;
  const preview = {
    release: {
      id: release.id,
      version: release.version,
      commit: release.commit_sha,
      shortCommit: release.short_commit,
      branch: release.branch,
      tag: release.tag,
    },
    previousRelease: previous ? {
      id: previous.id,
      commit: previous.commit_sha,
      shortCommit: previous.short_commit,
    } : null,
    environment: config.appEnvironment,
    operation: options.type,
    maintenanceRequested: maintenance,
    pm2Process: config.deployPm2Process || 'non configurato',
    dataImpact: 'Nessuna modifica automatica al database o ai dati applicativi.',
    softwareImpact: 'Aggiornamento codice/build e reload PM2.',
    availabilityImpact: maintenance ? 'Manutenzione attiva durante deploy.' : 'Possibile breve interruzione durante reload PM2.',
    steps: DEPLOY_STEPS.map(([step, progress, label]) => ({ step, progress, label })),
    automaticTechnicalRollback: true,
  };
  const correlationId = randomUUID();
  await pool.query(
    `update devops_jobs set status='cancelled',completed_at=now(),updated_at=now()
     where environment=$1 and user_id=$2 and type=$3 and status='queued'`,
     [config.appEnvironment, user.id, options.type],
  );
  const { rows: [job] } = await pool.query(
    `insert into devops_jobs
      (type,environment,release_id,previous_release_id,status,risk_level,user_id,correlation_id,preview,current_step)
     values ($1,$2,$3,$4,'queued',$5,$6,$7,$8,'preview')
     returning *`,
    [
      options.type,
      config.appEnvironment,
      release.id,
      previous?.id || null,
      options.riskLevel,
      user.id,
      correlationId,
      preview,
    ],
  );
  await addEvent(job.id, 'preview', 'info', 'Anteprima deploy creata. Nessuna modifica software eseguita.', 0);
  await writeDevOpsAudit({
    correlationId,
    operation: options.type === 'rollback_software' ? 'rollback.preview' : 'deploy.previewed',
    userId: user.id,
    status: 'success',
    message: 'Anteprima deploy software creata.',
    riskOperation: options.riskOperation,
    metadata: {
      jobId: job.id,
      releaseId: release.id,
      shortCommit: release.short_commit,
      targetRelease: release.id,
      targetCommit: release.short_commit,
      currentRelease: previous?.id || null,
      currentCommit: previous?.short_commit || null,
      maintenance: Boolean(maintenance),
      environment: config.appEnvironment,
    },
  });
  return publicJob(job);
}

const markJobStatus = async (jobId, status, details = {}) => {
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

export async function runSoftwareTransition(jobId, user, adapterFactory = createProductionAdapter) {
  let adapter;
  let releaseDirectory;
  let snapshotDirectory;
  let releaseActivated = false;
  let maintenanceActivated = false;
  const { rows: [job] } = await pool.query(`${jobSelect} where j.id=$1`, [jobId]);
  if (!job) throw new DeployServiceError('Job deploy non trovato.', 404, 'DEPLOY_JOB_NOT_FOUND');
  if (job.user_id !== user.id || job.status !== 'running') {
    throw new DeployServiceError('Il job non è eseguibile da questo stato.', 409, 'DEPLOY_JOB_STATE_INVALID');
  }
  const { rows: [release] } = await pool.query('select * from devops_releases where id=$1', [job.release_id]);
  if (!release) throw new DeployServiceError('Release selezionata non disponibile.', 404, 'DEPLOY_RELEASE_NOT_FOUND');
  const maintenanceRequested = Boolean(job.preview?.maintenanceRequested);
  const isRollback = job.type === 'rollback_software';
  const auditPrefix = isRollback ? 'rollback' : 'deploy';
  const riskOperation = isRollback ? 'rollback.software' : 'deploy.publish';
  const dataBefore = isRollback ? await captureDataInvariants() : null;

  try {
    await markJobStatus(jobId, 'running');
    await addEvent(jobId, 'validate_release', 'info', DEPLOY_STEPS[0][2], DEPLOY_STEPS[0][1]);
    adapter = await adapterFactory();
    await adapter.verifyRelease(release.commit_sha);
    if (maintenanceRequested) {
      const activeMaintenance = await getActiveMaintenance();
      if (!activeMaintenance.active) {
        await activateMaintenance(user, {
          reason: `${isRollback ? 'Rollback' : 'Deploy'} software ${release.short_commit}`,
          operationType: job.type,
          operationId: jobId,
          confirmation: 'ATTIVA MANUTENZIONE',
        });
        maintenanceActivated = true;
      }
    }

    await addEvent(jobId, 'snapshot_release', 'info', DEPLOY_STEPS[1][2], DEPLOY_STEPS[1][1]);
    snapshotDirectory = await adapter.snapshotCurrent(jobId);
    await addEvent(
      jobId,
      'configuration_guard',
      'success',
      'Backup configurazione creato. Il sistema destinazione conserva DATABASE_URL, JWT_SECRET, CORS_ORIGIN, VITE_API_URL, DEVOPS_UPLOAD_SECRET e PRODUCTION_DEVOPS_URL.',
      20,
    );
    await addEvent(jobId, 'prepare_release', 'info', DEPLOY_STEPS[2][2], DEPLOY_STEPS[2][1]);
    releaseDirectory = await adapter.prepareRelease(release.commit_sha, jobId);
    await addEvent(jobId, 'install_dependencies', 'info', 'Installazione dipendenze nella release isolata.', 40);
    const fingerprint = await adapter.installAndTest(releaseDirectory);
    await addEvent(jobId, 'build_and_test', 'success', 'Build e test automatici completati.', 60);
    if (adapter.validateStaging) {
      await adapter.validateStaging(releaseDirectory);
      await addEvent(jobId, 'health_test', 'success', 'Artefatti staging validati prima dello switch.', 66);
    }
    await adapter.verifyConfiguration();
    await addEvent(jobId, 'activate_release', 'info', DEPLOY_STEPS[5][2], DEPLOY_STEPS[5][1]);
    releaseActivated = true;
    await adapter.activateRelease(releaseDirectory);
    await adapter.verifyConfiguration();
    await addEvent(jobId, 'reload_pm2', 'info', DEPLOY_STEPS[6][2], DEPLOY_STEPS[6][1]);
    await adapter.reloadPm2();
    await addEvent(jobId, 'health_check', 'info', 'Health check applicazione avviato.', 92);
    const health = await adapter.healthCheck();
    await addEvent(jobId, 'finalize', 'success', DEPLOY_STEPS[8][2], 100);

    await pool.query('update devops_releases set is_current=false where environment=$1 and is_current', [config.appEnvironment]);
    await pool.query('update devops_releases set is_current=true,artifact_fingerprint=$2,build_date=now(),updated_at=now() where id=$1', [release.id, fingerprint]);
    if (maintenanceActivated) {
      await deactivateMaintenance(user, { confirmation: 'DISATTIVA MANUTENZIONE' });
      maintenanceActivated = false;
    }
    const dataAfter = isRollback ? await captureDataInvariants() : null;
    const databaseUnchanged = !isRollback || JSON.stringify(dataBefore) === JSON.stringify(dataAfter);
    if (!databaseUnchanged) {
      throw new DeployServiceError('I conteggi dati sono cambiati durante il rollback software.', 500, 'ROLLBACK_DATA_INVARIANT_FAILED');
    }
    await markJobStatus(jobId, 'succeeded', {
      result: {
        healthCheck: health,
        artifactFingerprint: fingerprint,
        configurationProtected: true,
        protectedKeys: [
          'DATABASE_URL',
          'VITE_API_URL',
          'CORS_ORIGIN',
          'JWT_SECRET',
          'DEVOPS_UPLOAD_SECRET',
          'PRODUCTION_DEVOPS_URL',
          'ADMIN_USERNAME',
          'ADMIN_PASSWORD',
        ],
        ...(isRollback ? { databaseUnchanged: true, dataInvariants: dataAfter } : {}),
      },
    });
    await writeDevOpsAudit({
      correlationId: job.correlation_id,
      operation: `${auditPrefix}.succeeded`,
      userId: user.id,
      status: 'success',
      message: isRollback ? 'Rollback software completato.' : 'Deploy software completato.',
      riskOperation,
      metadata: {
        jobId,
        releaseId: release.id,
        shortCommit: release.short_commit,
        currentReleaseId: job.previous_release_id,
        currentCommit: job.preview?.currentRelease?.shortCommit || null,
        targetReleaseId: release.id,
        targetCommit: release.short_commit,
        healthCheck: health,
        databaseUnchanged,
        durationMs: job.started_at ? Date.now() - new Date(job.started_at).getTime() : null,
        maintenanceMode: maintenanceRequested,
      },
    });
  } catch (error) {
    const originalError = error;
    if (adapter?.restoreConfiguration) {
      try {
        await adapter.restoreConfiguration();
        await addEvent(jobId, 'configuration_guard', 'success', 'Configurazione server precedente preservata.', 96);
      } catch (restoreConfigurationError) {
        await addEvent(
          jobId,
          'configuration_guard',
          'error',
          `Ripristino configurazione server non completato: ${restoreConfigurationError.message}`,
          96,
        ).catch(() => {});
      }
    }
    if (Array.isArray(error?.changedKeys) && error.changedKeys.length) {
      await addEvent(
        jobId,
        'configuration_guard',
        'warning',
        `Valori protetti ignorati e mantenuti dal sistema destinazione: ${error.changedKeys.join(', ')}.`,
        96,
      ).catch(() => {});
    }
    if (releaseActivated && adapter && snapshotDirectory) {
      await markJobStatus(jobId, 'rolling_back');
      await addEvent(jobId, 'auto_recovery', 'warning', 'Health check fallito: riattivazione release software precedente.', 94);
      try {
        await adapter.activateRelease(snapshotDirectory);
        await adapter.reloadPm2();
        await adapter.healthCheck();
        await addEvent(jobId, 'auto_recovery', 'success', 'Auto recovery completato e health check precedente verificato.', 100);
        if (isRollback) {
          const dataAfter = await captureDataInvariants();
          const databaseUnchanged = JSON.stringify(dataBefore) === JSON.stringify(dataAfter);
          await markJobStatus(jobId, 'rolled_back', { result: { rollbackTechnical: true, databaseUnchanged, dataInvariants: dataAfter } });
          await writeDevOpsAudit({
            correlationId: randomUUID(),
            operation: 'rollback.auto_recovered',
            userId: user.id,
            status: 'success',
            message: 'Rollback software non riuscito; release corrente ripristinata automaticamente.',
            riskOperation: 'rollback.software',
            metadata: {
              jobId,
              releaseId: release.id,
              healthRecovered: true,
              databaseUnchanged,
              durationMs: job.started_at ? Date.now() - new Date(job.started_at).getTime() : null,
              maintenanceMode: maintenanceRequested,
            },
          });
        } else {
          await markJobStatus(jobId, 'rolled_back', {
            errorCode: error.code || 'DEPLOY_FAILED',
            errorMessage: 'Deploy fallito; rollback tecnico completato.',
            result: { rollbackTechnical: true, previousReleaseId: job.previous_release_id },
          });
        }
      } catch (rollbackError) {
        const recoveredData = isRollback ? await captureDataInvariants() : null;
        await markJobStatus(jobId, 'failed', {
          errorCode: rollbackError.code || error.code || 'DEPLOY_ROLLBACK_FAILED',
          errorMessage: 'Deploy fallito e rollback tecnico non verificato.',
          result: {
            rollbackTechnical: false,
            ...(isRollback ? {
              databaseUnchanged: JSON.stringify(dataBefore) === JSON.stringify(recoveredData),
              dataInvariants: recoveredData,
            } : {}),
          },
        });
        await addEvent(jobId, 'auto_recovery', 'error', 'Auto recovery non riuscito. Maintenance Mode conservata.', 100);
      }
    } else {
      await markJobStatus(jobId, 'failed', {
        errorCode: error.code || 'DEPLOY_FAILED',
        errorMessage: error.message || 'Deploy software non riuscito.',
        result: { rollbackTechnical: false },
      });
    }
    if (maintenanceActivated) {
      try {
        const { rows: [latestJob] } = await pool.query('select status from devops_jobs where id=$1', [jobId]);
        if (latestJob?.status === 'rolled_back') {
          await deactivateMaintenance(user, { confirmation: 'DISATTIVA MANUTENZIONE' });
          maintenanceActivated = false;
        }
      } catch {
        // Keep maintenance active when the final state is uncertain.
      }
    }
    await writeDevOpsAudit({
      correlationId: job.correlation_id,
      operation: `${auditPrefix}.failed`,
      userId: user.id,
      status: 'error',
      message: isRollback ? 'Rollback software non riuscito.' : 'Deploy software non riuscito.',
      riskOperation,
      metadata: {
        jobId,
        releaseId: release.id,
        shortCommit: release.short_commit,
        currentReleaseId: job.previous_release_id,
        currentCommit: job.preview?.currentRelease?.shortCommit || null,
        targetReleaseId: release.id,
        targetCommit: release.short_commit,
        errorCode: originalError.code || 'DEPLOY_FAILED',
        rollbackTechnical: releaseActivated,
        databaseUnchanged: !isRollback || JSON.stringify(dataBefore) === JSON.stringify(await captureDataInvariants()),
        durationMs: job.started_at ? Date.now() - new Date(job.started_at).getTime() : null,
        maintenanceMode: maintenanceRequested,
      },
    }).catch(() => {});
    const { rows: [finalJob] } = await pool.query('select status from devops_jobs where id=$1', [jobId]);
    if (isRollback && finalJob?.status === 'rolled_back') {
      await addEvent(jobId, 'recovered', 'success', 'Rollback fallito recuperato automaticamente alla release precedente.', 100).catch(() => {});
    } else {
      await addEvent(jobId, 'failed', 'error', 'Transizione software interrotta e audit registrata.', 100).catch(() => {});
    }
  } finally {
    if (releaseDirectory) await adapter?.cleanup?.(releaseDirectory).catch(() => {});
    if (snapshotDirectory) await adapter?.cleanup?.(snapshotDirectory).catch(() => {});
  }
}

export const runDeployJob = (jobId, user, adapterFactory = createProductionAdapter) =>
  runSoftwareTransition(jobId, user, adapterFactory);
export const rollbackSoftwareJob = (jobId, user, adapterFactory = createProductionAdapter) =>
  runSoftwareTransition(jobId, user, adapterFactory);

export const getSoftwareJob = getDeployJob;
export const getSoftwareJobEvents = getDeployJobEvents;

export async function recoverInterruptedDeployJobs() {
  const { rows } = await pool.query(
    `update devops_jobs
     set status='failed',error_code='DEPLOY_SERVER_RESTARTED',
         error_message='Server riavviato durante il deploy. Stato software da verificare.',
         completed_at=now(),updated_at=now()
     where type in ('deploy_software','rollback_software') and status in ('running','rolling_back')
     returning id,type,user_id,correlation_id,release_id`,
  );
  for (const row of rows) {
    const isRollback = row.type === 'rollback_software';
    await writeDevOpsAudit({
      correlationId: row.correlation_id,
      operation: isRollback ? 'rollback.failed' : 'deploy.interrupted',
      userId: row.user_id,
      status: 'error',
      message: `${isRollback ? 'Rollback' : 'Deploy'} interrotto dal riavvio del server; verifica software richiesta.`,
      riskOperation: isRollback ? 'rollback.software' : 'deploy.publish',
      metadata: { jobId: row.id, releaseId: row.release_id },
    }).catch(() => {});
  }
  return rows.length;
}

export async function executeDeploy(jobId, user, payload) {
  if (payload?.confirmation !== 'PUBBLICA VERSIONE') {
    throw new DeployServiceError('Conferma deploy non valida.', 422, 'DEPLOY_CONFIRMATION_INVALID');
  }
  const job = await getDeployJob(jobId);
  if (job.status !== 'queued' || job.type !== 'deploy_software') throw new DeployServiceError('Job già avviato o terminato.', 409, 'DEPLOY_JOB_STATE_INVALID');
  let claimed;
  try {
    const result = await pool.query(
      `update devops_jobs
       set status='running',started_at=now(),updated_at=now()
       where id=$1 and user_id=$2 and status='queued'
       returning id`,
      [jobId, user.id],
    );
    claimed = result.rows[0];
  } catch (error) {
    if (error.code === '23505') throw new DeployServiceError('È già in corso un deploy per questo ambiente.', 409, 'DEPLOY_ALREADY_RUNNING');
    throw error;
  }
  if (!claimed) throw new DeployServiceError('Un altro deploy è già in esecuzione.', 409, 'DEPLOY_ALREADY_RUNNING');
  void runDeployJob(jobId, user);
  return { job: { ...job, status: 'running' } };
}

export async function executeSoftwareJob(jobId, user, options, adapterFactory = createProductionAdapter) {
  if (options.confirmation !== 'RIPRISTINA VERSIONE' || options.operation !== 'rollback_software') {
    throw new DeployServiceError('Conferma rollback non valida.', 422, 'ROLLBACK_CONFIRMATION_INVALID');
  }
  const job = await getSoftwareJob(jobId);
  if (job.status !== 'queued' || job.type !== 'rollback_software') {
    throw new DeployServiceError('Job rollback già avviato o terminato.', 409, 'ROLLBACK_JOB_STATE_INVALID');
  }
  let claimed;
  try {
    const result = await pool.query(
      `update devops_jobs
       set status='running',started_at=now(),updated_at=now()
       where id=$1 and user_id=$2 and status='queued'
       returning id`,
      [jobId, user.id],
    );
    claimed = result.rows[0];
  } catch (error) {
    if (error.code === '23505') throw new DeployServiceError('È già in corso una transizione software.', 409, 'SOFTWARE_TRANSITION_RUNNING');
    throw error;
  }
  if (!claimed) throw new DeployServiceError('È già in corso una transizione software.', 409, 'SOFTWARE_TRANSITION_RUNNING');
  await writeDevOpsAudit({
    correlationId: job.preview?.correlationId || randomUUID(),
    operation: 'rollback.started',
    userId: user.id,
    status: 'success',
    message: 'Rollback software avviato.',
    riskOperation: 'rollback.software',
    metadata: {
      jobId,
      releaseId: job.releaseId,
      previousReleaseId: job.previousReleaseId,
      currentRelease: job.preview?.currentRelease,
      targetRelease: job.preview?.targetRelease,
      maintenanceMode: true,
    },
  });
  void runSoftwareTransition(jobId, user, adapterFactory);
  return { job: { ...job, status: 'running' } };
}
