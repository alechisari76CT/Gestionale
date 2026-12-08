import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { pool } from '../db.js';
import { writeDevOpsAudit } from './backupService.js';

export class MaintenanceServiceError extends Error {
  constructor(message, statusCode = 400, code = 'MAINTENANCE_ERROR') {
    super(message);
    this.name = 'MaintenanceServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const canModifyDuringMaintenance = (user, path) =>
  ['admin', 'super_admin'].includes(user?.role) || String(path).startsWith('/api/devops');

export const validateMaintenanceReason = (value) => {
  const reason = String(value || '').trim();
  if (reason.length < 5) {
    throw new MaintenanceServiceError('Indica un motivo di almeno 5 caratteri.', 422, 'MAINTENANCE_REASON_REQUIRED');
  }
  if (reason.length > 500) {
    throw new MaintenanceServiceError('Il motivo può contenere al massimo 500 caratteri.', 422, 'MAINTENANCE_REASON_TOO_LONG');
  }
  return reason;
};

const publicMaintenance = (row, { includeOperationId = true } = {}) => ({
  active: Boolean(row?.active),
  reason: row?.active ? row.reason : null,
  operationType: row?.active ? row.operation_type || null : null,
  operationId: includeOperationId && row?.active ? row.operation_id || null : null,
  activatedAt: row?.active ? row.activated_at : null,
  activatedBy: row?.active ? row.activated_by_name || null : null,
  environment: row?.environment || config.appEnvironment,
});

export async function getActiveMaintenance(client = pool) {
  const { rows: orphaned } = await client.query(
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
  if (orphaned.length) {
    console.error('Orphaned restore maintenance deactivated on read.', {
      count: orphaned.length,
      maintenance: orphaned,
    });
  }
  const { rows: [row] } = await client.query(
    `select m.*,coalesce(u.display_name,u.username) as activated_by_name
     from devops_maintenance m
     join users u on u.id=m.activated_by
     where m.environment=$1 and m.active
     limit 1`,
    [config.appEnvironment],
  );
  return row ? publicMaintenance(row, { includeOperationId: false }) : {
    active: false,
    reason: null,
    operationType: null,
    operationId: null,
    activatedAt: null,
    activatedBy: null,
    environment: config.appEnvironment,
  };
}

export async function activateMaintenance(user, payload) {
  const reason = validateMaintenanceReason(payload?.reason);
  if (payload?.confirmation !== 'ATTIVA MANUTENZIONE') {
    throw new MaintenanceServiceError('Conferma di attivazione non valida.', 422, 'MAINTENANCE_CONFIRMATION_INVALID');
  }
  const operationType = payload?.operationType ? String(payload.operationType).trim().slice(0, 80) : null;
  const operationId = payload?.operationId || null;
  if (operationId && !/^[0-9a-f-]{36}$/i.test(operationId)) {
    throw new MaintenanceServiceError('Identificativo operazione non valido.', 422, 'MAINTENANCE_OPERATION_ID_INVALID');
  }
  const client = await pool.connect();
  const correlationId = randomUUID();
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(817246391027::bigint)');
    const { rows: [existing] } = await client.query(
      'select id from devops_maintenance where environment=$1 and active limit 1',
      [config.appEnvironment],
    );
    if (existing) {
      throw new MaintenanceServiceError('La manutenzione è già attiva per questo ambiente.', 409, 'MAINTENANCE_ALREADY_ACTIVE');
    }
    const { rows: [row] } = await client.query(
      `insert into devops_maintenance
        (environment,active,reason,operation_type,operation_id,activated_by,correlation_id)
       values ($1,true,$2,$3,$4,$5,$6)
       returning *`,
      [config.appEnvironment, reason, operationType, operationId, user.id, correlationId],
    );
    await writeDevOpsAudit({
      correlationId,
      operation: 'maintenance.enabled',
      userId: user.id,
      status: 'success',
      message: 'Maintenance Mode attivata.',
      riskOperation: 'maintenance.mode',
      metadata: { reason, operationType, environment: config.appEnvironment },
      db: client,
    });
    await client.query('commit');
    return publicMaintenance({
      ...row,
      activated_by_name: user.display_name || user.username,
    });
  } catch (error) {
    await client.query('rollback');
    if (error.code === '23505') {
      throw new MaintenanceServiceError('La manutenzione è già attiva per questo ambiente.', 409, 'MAINTENANCE_ALREADY_ACTIVE');
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function deactivateMaintenance(user, payload) {
  if (payload?.confirmation !== 'DISATTIVA MANUTENZIONE') {
    throw new MaintenanceServiceError('Conferma di disattivazione non valida.', 422, 'MAINTENANCE_CONFIRMATION_INVALID');
  }
  const client = await pool.connect();
  const correlationId = randomUUID();
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(817246391027::bigint)');
    const { rows: [row] } = await client.query(
      `select * from devops_maintenance
       where environment=$1 and active
       for update limit 1`,
      [config.appEnvironment],
    );
    if (!row) {
      throw new MaintenanceServiceError('Maintenance Mode non attiva.', 409, 'MAINTENANCE_NOT_ACTIVE');
    }
    const { rows: [updated] } = await client.query(
      `update devops_maintenance
       set active=false,deactivated_by=$2,deactivated_at=now(),updated_at=now()
       where id=$1
       returning *`,
      [row.id, user.id],
    );
    const durationMs = Math.max(0, new Date(updated.deactivated_at) - new Date(row.activated_at));
    await writeDevOpsAudit({
      correlationId,
      operation: 'maintenance.disabled',
      userId: user.id,
      status: 'success',
      message: 'Maintenance Mode disattivata.',
      riskOperation: 'maintenance.mode',
      metadata: {
        reason: row.reason,
        operationType: row.operation_type,
        environment: config.appEnvironment,
        durationMs,
      },
      db: client,
    });
    await client.query('commit');
    return {
      active: false,
      reason: null,
      operationType: null,
      operationId: null,
      activatedAt: null,
      activatedBy: null,
      environment: config.appEnvironment,
      durationMs,
    };
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}
