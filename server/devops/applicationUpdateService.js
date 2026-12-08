import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { pool } from '../db.js';
import { writeDevOpsAudit } from './backupService.js';

export const APPLICATION_UPDATE_WORKSPACE = '/opt/gestionale';
export const APPLICATION_UPDATE_PROCESS = 'gestionale';
export const APPLICATION_UPDATE_TIMEOUT_MS = 15 * 60 * 1000;
export const APPLICATION_UPDATE_COMMANDS = Object.freeze([
  { key: 'fetch', label: 'git fetch origin', command: 'git', args: ['fetch', 'origin'], progress: 20 },
  { key: 'pull', label: 'git pull origin main', command: 'git', args: ['pull', 'origin', 'main'], progress: 40 },
  { key: 'install', label: 'npm install', command: 'npm', args: ['install'], progress: 60 },
  { key: 'build', label: 'npm run build', command: 'npm', args: ['run', 'build'], progress: 78 },
  { key: 'restart', label: 'pm2 restart gestionale', command: 'pm2', args: ['restart', APPLICATION_UPDATE_PROCESS], progress: 90 },
  { key: 'status', label: 'pm2 status', command: 'pm2', args: ['status'], progress: 100 },
]);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class ApplicationUpdateError extends Error {
  constructor(message, statusCode = 500, code = 'APPLICATION_UPDATE_ERROR') {
    super(message);
    this.name = 'ApplicationUpdateError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const publicApplicationUpdateJob = (row) => ({
  id: row.id,
  type: row.type,
  environment: row.environment,
  status: row.status,
  progressPercent: row.progress_percent,
  currentStep: row.current_step,
  result: row.result || {},
  errorCode: row.error_code,
  errorMessage: row.error_message,
  user: row.user_name || row.display_name || null,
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

export async function getApplicationUpdateJob(jobId) {
  if (!UUID_PATTERN.test(String(jobId))) {
    throw new ApplicationUpdateError('ID aggiornamento non valido.', 400, 'APPLICATION_UPDATE_ID_INVALID');
  }
  const { rows: [row] } = await pool.query(
    `select j.*,coalesce(u.display_name,u.username) as user_name
     from devops_jobs j
     left join users u on u.id=j.user_id
     where j.id=$1 and j.type='application_update'`,
    [jobId],
  );
  if (!row) throw new ApplicationUpdateError('Aggiornamento non trovato.', 404, 'APPLICATION_UPDATE_NOT_FOUND');
  return publicApplicationUpdateJob(row);
}

export async function getApplicationUpdateEvents(jobId) {
  await getApplicationUpdateJob(jobId);
  const { rows } = await pool.query(
    'select * from devops_job_events where job_id=$1 order by created_at,id',
    [jobId],
  );
  return rows.map(publicEvent);
}

export async function startApplicationUpdate(user) {
  if (!['admin', 'super_admin'].includes(user?.role)) {
    throw new ApplicationUpdateError('Operazione consentita esclusivamente agli amministratori.', 403, 'ADMIN_REQUIRED');
  }
  const correlationId = randomUUID();
  let job;
  try {
    const result = await pool.query(
      `insert into devops_jobs
        (type,environment,status,risk_level,user_id,correlation_id,preview,current_step)
       values ('application_update',$1,'queued','caution',$2,$3,$4,'preparing')
       returning *`,
      [
        config.appEnvironment,
        user.id,
        correlationId,
        {
          workspace: APPLICATION_UPDATE_WORKSPACE,
          process: APPLICATION_UPDATE_PROCESS,
          timeoutMs: APPLICATION_UPDATE_TIMEOUT_MS,
          commands: APPLICATION_UPDATE_COMMANDS.map((entry) => entry.label),
          availabilityNotice: 'L’applicazione potrebbe non essere disponibile per alcuni secondi.',
        },
      ],
    );
    job = result.rows[0];
  } catch (error) {
    if (error.code === '23505') {
      throw new ApplicationUpdateError('È già in corso un aggiornamento applicazione.', 409, 'APPLICATION_UPDATE_IN_PROGRESS');
    }
    throw error;
  }

  await addEvent(job.id, 'preparing', 'info', 'Aggiornamento applicazione accodato. Avvio worker isolato.', 0);
  await writeDevOpsAudit({
    correlationId,
    operation: 'application_update.started',
    userId: user.id,
    status: 'started',
    message: 'Aggiornamento applicazione avviato.',
    riskOperation: 'application.update',
    metadata: {
      jobId: job.id,
      workspace: APPLICATION_UPDATE_WORKSPACE,
      process: APPLICATION_UPDATE_PROCESS,
      timeoutMs: APPLICATION_UPDATE_TIMEOUT_MS,
    },
  });

  const workerPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'applicationUpdateWorker.js');
  const worker = spawn(process.execPath, [workerPath, job.id], {
    cwd: process.cwd(),
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: process.env,
  });
  worker.unref();
  worker.once('error', async (error) => {
    await pool.query(
      `update devops_jobs
       set status='failed',error_code='APPLICATION_UPDATE_WORKER_FAILED',
           error_message=$2,completed_at=now(),updated_at=now()
       where id=$1 and status='queued'`,
      [job.id, `Avvio worker non riuscito: ${error.message}`],
    ).catch(() => {});
  });

  return getApplicationUpdateJob(job.id);
}

export function isGestionaleOnline(statusOutput) {
  const plain = String(statusOutput || '').replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, '');
  return plain.split(/\r?\n/).some((line) =>
    /\bgestionale\b/i.test(line) && /\bonline\b/i.test(line)
  );
}

