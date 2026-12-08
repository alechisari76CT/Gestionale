import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, stat } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { config } from '../config.js';
import { pool } from '../db.js';
import { writeDevOpsAudit } from './backupService.js';
import {
  protectEnvironment,
  restoreProtectedEnvironment,
  verifyProtectedEnvironment,
} from './environmentProtectionService.js';
import {
  APPLICATION_UPDATE_COMMANDS,
  APPLICATION_UPDATE_PROCESS,
  APPLICATION_UPDATE_TIMEOUT_MS,
  APPLICATION_UPDATE_WORKSPACE,
  isGestionaleOnline,
} from './applicationUpdateService.js';

const jobId = String(process.argv[2] || '');
let environmentProtection = null;

class ApplicationUpdateWorkerError extends Error {
  constructor(message, command, code = 'APPLICATION_UPDATE_COMMAND_FAILED') {
    super(message);
    this.name = 'ApplicationUpdateWorkerError';
    this.command = command;
    this.code = code;
  }
}

const event = async (jobIdValue, step, level, message, progressPercent) => {
  await pool.query(
    `insert into devops_job_events(job_id,step,level,message,progress_percent)
     values ($1,$2,$3,$4,$5)`,
    [jobIdValue, step, level, message, progressPercent],
  );
  await pool.query(
    `update devops_jobs
     set current_step=$2,progress_percent=$3,updated_at=now()
     where id=$1`,
    [jobIdValue, step, progressPercent],
  );
};

const normalizeLines = (buffer, callback, flush = false) => {
  const lines = buffer.split(/\r?\n/);
  if (!flush) return { remaining: lines.pop() || '', lines };
  return { remaining: '', lines: buffer ? lines : [] };
};

const executeCommand = ({ key, command, args, label, progress, timeout = APPLICATION_UPDATE_TIMEOUT_MS }, record) => new Promise((resolve, reject) => {
  const child = spawn(command, args, {
    cwd: APPLICATION_UPDATE_WORKSPACE,
    env: { ...process.env, NO_COLOR: '1', PM2_NO_COLOR: '1', CI: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stdout = '';
  let stderr = '';
  let writeQueue = Promise.resolve();
  let timedOut = false;
  let stdoutBuffer = '';
  let stderrBuffer = '';

  const consume = (stream, chunk) => {
    const text = chunk.toString();
    if (stream === 'stdout') {
      stdout += text;
      stdoutBuffer += text;
    } else {
      stderr += text;
      stderrBuffer += text;
    }
    const normalized = normalizeLines(stream === 'stdout' ? stdoutBuffer : stderrBuffer, null);
    if (stream === 'stdout') stdoutBuffer = normalized.remaining;
    else stderrBuffer = normalized.remaining;
    for (const line of normalized.lines) {
      writeQueue = writeQueue.then(() => record(key, stream, line, progress));
    }
  };

  child.stdout.on('data', (chunk) => consume('stdout', chunk));
  child.stderr.on('data', (chunk) => consume('stderr', chunk));
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 5000).unref();
  }, timeout);

  child.once('error', (error) => {
    clearTimeout(timer);
    reject(new ApplicationUpdateWorkerError(
      `${label}: comando non disponibile (${error.message}).`,
      label,
      `${command.toUpperCase()}_UNAVAILABLE`,
    ));
  });
  child.once('close', async (code, signal) => {
    clearTimeout(timer);
    const finalStdout = normalizeLines(stdoutBuffer, null, true).lines;
    const finalStderr = normalizeLines(stderrBuffer, null, true).lines;
    for (const line of finalStdout) writeQueue = writeQueue.then(() => record(key, 'stdout', line, progress));
    for (const line of finalStderr) writeQueue = writeQueue.then(() => record(key, 'stderr', line, progress));
    await writeQueue.catch(() => {});
    if (timedOut) {
      reject(new ApplicationUpdateWorkerError(`${label}: timeout dopo ${Math.round(timeout / 60000)} minuti.`, label, 'APPLICATION_UPDATE_TIMEOUT'));
    } else if (code === 0) {
      resolve({ key, label, command, args, code, stdout, stderr });
    } else {
      reject(new ApplicationUpdateWorkerError(
        `${label}: comando fallito con codice ${code ?? signal}.`,
        label,
        'APPLICATION_UPDATE_COMMAND_FAILED',
      ));
    }
  });
});

const saveCommandResults = async (jobIdValue, commandResults) => {
  await pool.query(
    `update devops_jobs
     set result=$2::jsonb,updated_at=now()
     where id=$1`,
    [jobIdValue, JSON.stringify({ commands: commandResults })],
  );
};

async function run() {
  if (!jobId || !/^[0-9a-f-]{36}$/i.test(jobId)) throw new Error('JOB_ID_INVALID');
  const { rows: [job] } = await pool.query(
    'select * from devops_jobs where id=$1 and type=$2 and status=$3',
    [jobId, 'application_update', 'queued'],
  );
  if (!job) throw new Error('APPLICATION_UPDATE_JOB_NOT_AVAILABLE');

  const commandResults = [];
  await pool.query(
    "update devops_jobs set status='running',started_at=now(),updated_at=now() where id=$1 and status='queued'",
    [jobId],
  );
  await event(jobId, 'prerequisites', 'info', `Verifica workspace ${APPLICATION_UPDATE_WORKSPACE}.`, 5);
  const workspace = await stat(APPLICATION_UPDATE_WORKSPACE).catch(() => null);
  if (!workspace?.isDirectory()) {
    throw new ApplicationUpdateWorkerError(`Cartella ${APPLICATION_UPDATE_WORKSPACE} non presente.`, 'workspace', 'APPLICATION_UPDATE_WORKSPACE_MISSING');
  }
  await access(APPLICATION_UPDATE_WORKSPACE, fsConstants.R_OK | fsConstants.W_OK | fsConstants.X_OK);
  environmentProtection = await protectEnvironment(APPLICATION_UPDATE_WORKSPACE, jobId);
  await event(jobId, 'configuration_guard', 'success', 'Backup configurazione server creato prima dell’aggiornamento.', 9);
  await event(jobId, 'prerequisites', 'success', 'Workspace /opt/gestionale presente e accessibile.', 8);

  const recordOutput = (commandKey, stream, line, progress) => {
    if (line === '') return Promise.resolve();
    return event(jobId, `${commandKey}:${stream}`, stream === 'stderr' ? 'warning' : 'info', line, progress);
  };

  for (const executable of ['git', 'npm', 'pm2']) {
    await event(jobId, 'prerequisites', 'info', `Verifica disponibilità ${executable}.`, 8);
    const probe = await executeCommand(
      { key: `probe_${executable}`, label: `${executable} --version`, command: executable, args: ['--version'], progress: 8 },
      recordOutput,
    );
    commandResults.push({ ...probe, prerequisite: true });
  }
  await saveCommandResults(jobId, commandResults);

  for (const command of APPLICATION_UPDATE_COMMANDS) {
    await event(jobId, command.key, 'info', `$ ${command.label}`, command.progress);
    if (command.key === 'status') await new Promise((resolve) => setTimeout(resolve, 3000));
    const result = await executeCommand(command, recordOutput);
    commandResults.push(result);
    await saveCommandResults(jobId, commandResults);
    try {
      await verifyProtectedEnvironment(environmentProtection);
    } catch (error) {
      await restoreProtectedEnvironment(environmentProtection);
      throw new ApplicationUpdateWorkerError(
        `Configurazione server cambiata (${(error.changedKeys || []).join(', ') || 'valori protetti'}); stato precedente ripristinato.`,
        command.label,
        error.code,
      );
    }
    await event(jobId, command.key, 'success', `Comando completato: ${command.label}`, command.progress);
    if (command.key === 'status' && !isGestionaleOnline(result.stdout)) {
      throw new ApplicationUpdateWorkerError(
        `Il processo ${APPLICATION_UPDATE_PROCESS} non risulta online dopo il riavvio.`,
        command.label,
        'PM2_PROCESS_OFFLINE',
      );
    }
  }

  await pool.query(
    `update devops_jobs
     set status='succeeded',progress_percent=100,current_step='completed',
         result=$2::jsonb,completed_at=now(),updated_at=now(),
         error_code=null,error_message=null
     where id=$1`,
    [jobId, JSON.stringify({ commands: commandResults, process: APPLICATION_UPDATE_PROCESS, online: true })],
  );
  await event(jobId, 'completed', 'success', `Aggiornamento completato. ${APPLICATION_UPDATE_PROCESS} è online.`, 100);
  await writeDevOpsAudit({
    correlationId: job.correlation_id,
    operation: 'application_update.succeeded',
    userId: job.user_id,
    status: 'success',
    message: `Aggiornamento applicazione completato; processo ${APPLICATION_UPDATE_PROCESS} online.`,
    riskOperation: 'application.update',
    metadata: {
      jobId,
      environment: config.appEnvironment,
      commands: commandResults.map(({ label, code }) => ({ label, code })),
      process: APPLICATION_UPDATE_PROCESS,
      online: true,
    },
  });
}

run().catch(async (error) => {
  if (environmentProtection) {
    try {
      await verifyProtectedEnvironment(environmentProtection);
    } catch {
      await restoreProtectedEnvironment(environmentProtection).catch(() => {});
    }
  }
  const normalized = error instanceof ApplicationUpdateWorkerError
    ? error
    : new ApplicationUpdateWorkerError(error.message || 'Aggiornamento applicazione non riuscito.', error.command || 'aggiornamento');
  const { rows: [job] } = await pool.query(
    `update devops_jobs
     set status='failed',error_code=$2,error_message=$3,current_step='failed',
         progress_percent=100,completed_at=now(),updated_at=now()
     where id=$1
     returning correlation_id,user_id`,
    [jobId, normalized.code, normalized.message],
  ).catch(() => ({ rows: [] }));
  await event(jobId, 'failed', 'error', `${normalized.command}: ${normalized.message}`, 100).catch(() => {});
  if (job) {
    await writeDevOpsAudit({
      correlationId: job.correlation_id || randomUUID(),
      operation: 'application_update.failed',
      userId: job.user_id,
      status: 'error',
      message: normalized.message,
      riskOperation: 'application.update',
      metadata: {
        jobId,
        command: normalized.command,
        code: normalized.code,
        environment: config.appEnvironment,
      },
    }).catch(() => {});
  }
}).finally(async () => {
  await pool.end().catch(() => {});
});

