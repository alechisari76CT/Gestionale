import { config } from '../config.js';
import { pool } from '../db.js';
import { writeDevOpsAudit } from './backupService.js';
import {
  createProductionAdapter,
} from './deployAdapter.js';
import {
  executeSoftwareJob,
  getSoftwareJob,
  getSoftwareJobEvents,
  previewSoftwareTransition,
  rollbackSoftwareJob,
} from './deployService.js';
import {
  ConfirmationServiceError,
  consumeOneTimeChallenge,
  createOneTimeChallenge,
} from './operationConfirmationService.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class RollbackServiceError extends Error {
  constructor(message, statusCode = 400, code = 'ROLLBACK_ERROR') {
    super(message);
    this.name = 'RollbackServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const canExecuteRollback = (role) => role === 'super_admin';

const validateRollbackTarget = async (releaseId) => {
  if (!UUID_PATTERN.test(releaseId)) throw new RollbackServiceError('Release destinazione non valida.', 400, 'ROLLBACK_RELEASE_ID_INVALID');
  const { rows: [target] } = await pool.query('select * from devops_releases where id=$1 and environment=$2', [releaseId, config.appEnvironment]);
  const { rows: [current] } = await pool.query('select * from devops_releases where environment=$1 and is_current limit 1', [config.appEnvironment]);
  if (!target || !current) throw new RollbackServiceError('Release corrente o destinazione non disponibile.', 404, 'ROLLBACK_RELEASE_NOT_FOUND');
  if (target.id === current.id) throw new RollbackServiceError('La release destinazione è già quella corrente.', 409, 'ROLLBACK_CURRENT_RELEASE');
  if (new Date(target.committed_at).getTime() >= new Date(current.committed_at).getTime()) {
    throw new RollbackServiceError('Il rollback richiede una release precedente alla corrente.', 409, 'ROLLBACK_TARGET_NOT_PREVIOUS');
  }
  const { rows: [{ release_distance: distance }] } = await pool.query(
    `select count(*)::int release_distance
     from devops_releases
     where environment=$1 and committed_at>$2 and committed_at<=$3`,
    [config.appEnvironment, target.committed_at, current.committed_at],
  );
  return { target, current, distance };
};

export async function previewRollback(user, releaseId) {
  const { target, current, distance } = await validateRollbackTarget(releaseId);
  const preview = await previewSoftwareTransition(user, releaseId, {
    type: 'rollback_software',
    riskLevel: 'dangerous',
    maintenanceRequested: true,
    riskOperation: 'rollback.software',
  });
  const result = {
    ...preview,
    preview: {
      ...preview.preview,
      operation: 'rollback_software',
      currentRelease: {
        id: current.id,
        version: current.version,
        commit: current.commit_sha,
        shortCommit: current.short_commit,
        tag: current.tag,
        committedAt: current.committed_at,
      },
      targetRelease: {
        id: target.id,
        version: target.version,
        commit: target.commit_sha,
        shortCommit: target.short_commit,
        tag: target.tag,
        committedAt: target.committed_at,
      },
      versionDifference: {
        releaseDistance: distance,
        from: current.version || current.short_commit,
        to: target.version || target.short_commit,
      },
      databaseImpact: 'NON MODIFICATO',
    },
  };
  await pool.query('update devops_jobs set preview=$2::jsonb where id=$1', [preview.id, JSON.stringify(result.preview)]);
  return result;
}

export async function createRollbackChallenge(user, releaseId, password) {
  if (!canExecuteRollback(user.role)) throw new RollbackServiceError('Rollback consentito esclusivamente a super_admin.', 403, 'SUPER_ADMIN_REQUIRED');
  await validateRollbackTarget(releaseId);
  try {
    const challenge = await createOneTimeChallenge(user, {
      operation: 'rollback_software',
      targetType: 'release',
      targetId: releaseId,
      password,
      passwordErrorCode: 'ROLLBACK_PASSWORD_INVALID',
    });
    return { ...challenge, releaseId };
  } catch (error) {
    if (error instanceof ConfirmationServiceError) {
      throw new RollbackServiceError(error.message, error.statusCode, error.code);
    }
    throw error;
  }
}

export async function executeRollback(user, jobId, payload, adapterFactory = createProductionAdapter) {
  if (!canExecuteRollback(user.role)) throw new RollbackServiceError('Rollback consentito esclusivamente a super_admin.', 403, 'SUPER_ADMIN_REQUIRED');
  if (payload?.confirmation !== 'RIPRISTINA VERSIONE' || payload?.understandSoftware !== true || payload?.understandDatabase !== true) {
    throw new RollbackServiceError('Conferme rollback incomplete.', 422, 'ROLLBACK_CONFIRMATION_INVALID');
  }
  const job = await getSoftwareJob(jobId);
  if (job.type !== 'rollback_software' || job.status !== 'queued') {
    throw new RollbackServiceError('Job rollback non eseguibile.', 409, 'ROLLBACK_JOB_STATE_INVALID');
  }
  const { rows: [active] } = await pool.query(
    `select id from devops_jobs
     where environment=$1 and id<>$2 and status in ('running','rolling_back')
     limit 1`,
    [config.appEnvironment, jobId],
  );
  if (active) {
    throw new RollbackServiceError('È già in corso una transizione software.', 409, 'SOFTWARE_TRANSITION_RUNNING');
  }
  try {
    await consumeOneTimeChallenge(user, {
      operation: 'rollback_software',
      targetId: job.releaseId,
      challenge: payload.challenge,
      errorCode: 'ROLLBACK_CHALLENGE_INVALID',
    });
  } catch (error) {
    if (error instanceof ConfirmationServiceError) {
      throw new RollbackServiceError(error.message, error.statusCode, error.code);
    }
    throw error;
  }
  return executeSoftwareJob(jobId, user, {
    confirmation: 'RIPRISTINA VERSIONE',
    operation: 'rollback_software',
  }, adapterFactory);
}

export const getRollbackJob = getSoftwareJob;
export const getRollbackEvents = getSoftwareJobEvents;
export const runRollbackJob = rollbackSoftwareJob;
