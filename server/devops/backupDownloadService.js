import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { config } from '../config.js';
import { pool } from '../db.js';
import { writeDevOpsAudit } from './backupService.js';

export const DOWNLOAD_REASONS = Object.freeze({
  local_migration: 'Migrazione ambiente locale',
  technical_verification: 'Verifica tecnica',
  external_backup: 'Backup esterno',
  technical_support: 'Supporto tecnico',
  other: 'Altro',
});

const TOKEN_TTL_MINUTES = 15;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class BackupDownloadError extends Error {
  constructor(message, statusCode = 403, code = 'BACKUP_DOWNLOAD_ERROR') {
    super(message);
    this.name = 'BackupDownloadError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

const checksumFile = async (filePath) => {
  const hash = createHash('sha256');
  await pipeline(createReadStream(filePath), hash);
  return hash.digest('hex');
};

const normalizeIp = (value) => {
  const address = String(value || '').trim().replace(/^::ffff:/, '');
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(address) || /^[0-9a-f:]+$/i.test(address)) return address;
  return null;
};

const publicTicket = (row, token) => ({
  id: row.id,
  token,
  expiresAt: row.expires_at,
  downloadUrl: `/api/devops/backup-downloads/${token}`,
  backupId: row.backup_id,
  reason: DOWNLOAD_REASONS[row.reason],
  sizeBytes: Number(row.size_bytes),
  checksumSha256: row.checksum_sha256,
});

const getReadyBackup = async (backupId) => {
  const { rows: [backup] } = await pool.query('select * from devops_backups where id=$1', [backupId]);
  if (!backup) throw new BackupDownloadError('Backup non trovato.', 404, 'BACKUP_NOT_FOUND');
  if (backup.status !== 'completed' || backup.integrity_status !== 'valid') {
    throw new BackupDownloadError('Il backup deve essere completato e integro.', 409, 'BACKUP_NOT_READY');
  }
  if (!backup.size_bytes || !backup.checksum_sha256) {
    throw new BackupDownloadError('Metadati integrità backup incompleti.', 409, 'BACKUP_METADATA_INCOMPLETE');
  }
  let fileStats;
  try {
    fileStats = await stat(backup.storage_path);
  } catch {
    throw new BackupDownloadError('File backup non disponibile.', 409, 'BACKUP_FILE_UNAVAILABLE');
  }
  if (!fileStats.isFile() || Number(fileStats.size) !== Number(backup.size_bytes)) {
    throw new BackupDownloadError('Il file backup non è coerente con l’inventario.', 409, 'BACKUP_FILE_CHANGED');
  }
  const checksum = await checksumFile(backup.storage_path);
  if (checksum !== backup.checksum_sha256) {
    throw new BackupDownloadError('Il checksum del backup non è coerente.', 409, 'BACKUP_CHECKSUM_MISMATCH');
  }
  return backup;
};

export const validateDownloadReason = (reason) => {
  if (!Object.hasOwn(DOWNLOAD_REASONS, reason)) {
    throw new BackupDownloadError('Seleziona un motivo download valido.', 422, 'DOWNLOAD_REASON_REQUIRED');
  }
  return reason;
};

export async function createDownloadTicket(backupId, user, payload, requestMetadata = {}) {
  if (!UUID_PATTERN.test(backupId)) throw new BackupDownloadError('Identificativo backup non valido.', 400, 'BACKUP_ID_INVALID');
  if (payload?.confirmation !== 'SCARICA BACKUP') {
    throw new BackupDownloadError('Conferma download non valida.', 422, 'DOWNLOAD_CONFIRMATION_INVALID');
  }
  const reason = validateDownloadReason(payload?.reason);
  const backup = await getReadyBackup(backupId);
  const token = randomBytes(32).toString('base64url');
  const tokenHash = sha256(token);
  const correlationId = randomUUID();
  const { rows: [active] } = await pool.query(
    `select count(*)::int count
     from devops_backup_downloads
     where user_id=$1 and status='requested' and expires_at>now()`,
    [user.id],
  );
  if (active.count >= 3) {
    throw new BackupDownloadError('Esistono già tre ticket download attivi.', 429, 'DOWNLOAD_TICKET_LIMIT');
  }
  const ipAddress = normalizeIp(requestMetadata.ip);
  const userAgentHash = requestMetadata.userAgent ? sha256(requestMetadata.userAgent) : null;
  const { rows: [ticket] } = await pool.query(
    `insert into devops_backup_downloads
      (backup_id,user_id,environment,reason,token_hash,expires_at,size_bytes,checksum_sha256,ip_address,user_agent_hash,correlation_id)
     values ($1,$2,$3,$4,$5,now()+($6||' minutes')::interval,$7,$8,$9,$10,$11)
     returning *`,
    [
      backup.id,
      user.id,
      config.appEnvironment,
      reason,
      tokenHash,
      TOKEN_TTL_MINUTES,
      backup.size_bytes,
      backup.checksum_sha256,
      ipAddress,
      userAgentHash,
      correlationId,
    ],
  );
  await writeDevOpsAudit({
    correlationId,
    operation: 'backup.download.requested',
    backupId: backup.id,
    userId: user.id,
    status: 'success',
    message: 'Ticket download backup creato.',
    riskOperation: 'backup.download',
    metadata: {
      reason,
      reasonLabel: DOWNLOAD_REASONS[reason],
      environment: config.appEnvironment,
      sizeBytes: Number(backup.size_bytes),
      expiresAt: ticket.expires_at,
      downloadId: ticket.id,
      ipAddress,
    },
  });
  return publicTicket(ticket, token);
}

export async function consumeDownloadToken(token) {
  if (typeof token !== 'string' || token.length < 40 || token.length > 128 || !/^[A-Za-z0-9_-]+$/.test(token)) {
    throw new BackupDownloadError('Ticket download non valido o scaduto.', 403, 'DOWNLOAD_TICKET_INVALID');
  }
  const tokenHash = sha256(token);
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: [ticket] } = await client.query(
      `select d.*,b.storage_path,b.status as backup_status,b.integrity_status,b.file_name,
              u.role as user_role,u.active as user_active
       from devops_backup_downloads d
       join devops_backups b on b.id=d.backup_id
       join users u on u.id=d.user_id
       where d.token_hash=$1
       for update of d`,
      [tokenHash],
    );
    if (!ticket
      || ticket.status !== 'requested'
      || new Date(ticket.expires_at).getTime() <= Date.now()
      || ticket.environment !== config.appEnvironment
      || !ticket.user_active
      || !['admin', 'super_admin'].includes(ticket.user_role)
      || ticket.backup_status !== 'completed'
      || ticket.integrity_status !== 'valid') {
      if (ticket?.status === 'requested' && new Date(ticket.expires_at).getTime() <= Date.now()) {
        await client.query(
          `update devops_backup_downloads set status='expired' where id=$1`,
          [ticket.id],
        );
      }
      await client.query('commit');
      throw new BackupDownloadError('Ticket download non valido o scaduto.', 403, 'DOWNLOAD_TICKET_INVALID');
    }
    const fileStats = await stat(ticket.storage_path).catch(() => null);
    if (!fileStats?.isFile() || Number(fileStats.size) !== Number(ticket.size_bytes)) {
      await client.query(
        `update devops_backup_downloads set status='failed',failed_at=now() where id=$1`,
        [ticket.id],
      );
      await client.query('commit');
      const error = new BackupDownloadError('File backup non disponibile.', 409, 'BACKUP_FILE_UNAVAILABLE');
      error.download = {
        id: ticket.id,
        backupId: ticket.backup_id,
        userId: ticket.user_id,
        reason: ticket.reason,
        correlationId: ticket.correlation_id,
        sizeBytes: Number(ticket.size_bytes),
        ipAddress: ticket.ip_address,
      };
      throw error;
    }
    const checksum = await checksumFile(ticket.storage_path);
    if (checksum !== ticket.checksum_sha256) {
      await client.query(
        `update devops_backup_downloads set status='failed',failed_at=now() where id=$1`,
        [ticket.id],
      );
      await client.query('commit');
      const error = new BackupDownloadError('Checksum backup non coerente.', 409, 'BACKUP_CHECKSUM_MISMATCH');
      error.download = {
        id: ticket.id,
        backupId: ticket.backup_id,
        userId: ticket.user_id,
        reason: ticket.reason,
        correlationId: ticket.correlation_id,
        sizeBytes: Number(ticket.size_bytes),
        ipAddress: ticket.ip_address,
      };
      throw error;
    }
    const { rows: [claimed] } = await client.query(
      `update devops_backup_downloads
       set status='used',used_at=now()
       where id=$1 and status='requested'
       returning *`,
      [ticket.id],
    );
    if (!claimed) {
      await client.query('rollback');
      throw new BackupDownloadError('Ticket download già utilizzato.', 403, 'DOWNLOAD_TICKET_USED');
    }
    await client.query('commit');
    return {
      id: ticket.id,
      backupId: ticket.backup_id,
      userId: ticket.user_id,
      reason: ticket.reason,
      correlationId: ticket.correlation_id,
      storagePath: ticket.storage_path,
      sizeBytes: Number(ticket.size_bytes),
      checksumSha256: ticket.checksum_sha256,
      downloadName: `gestionale-backup-${ticket.backup_id.slice(0, 8)}.dump.gz`,
      requestedAt: ticket.requested_at,
      ipAddress: ticket.ip_address,
      usedAt: claimed.used_at,
    };
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function completeDownload(download, startedAt) {
  await pool.query(
    `update devops_backup_downloads
     set status='completed',completed_at=now()
     where id=$1 and status='used'`,
    [download.id],
  );
  await writeDevOpsAudit({
    correlationId: download.correlationId,
    operation: 'backup.download.completed',
    backupId: download.backupId,
    userId: download.userId,
    status: 'success',
    message: 'Download backup completato.',
    riskOperation: 'backup.download',
    metadata: {
      reason: download.reason,
      reasonLabel: DOWNLOAD_REASONS[download.reason],
      sizeBytes: download.sizeBytes,
      environment: config.appEnvironment,
      durationMs: Date.now() - startedAt,
      downloadId: download.id,
      ipAddress: download.ipAddress,
    },
  });
}

export async function failDownload(download, message = 'Download backup non completato.') {
  await pool.query(
    `update devops_backup_downloads
     set status='failed',failed_at=now()
     where id=$1 and status in ('used','requested')`,
    [download.id],
  );
  await writeDevOpsAudit({
    correlationId: randomUUID(),
    operation: 'backup.download.failed',
    backupId: download.backupId,
    userId: download.userId,
    status: 'error',
    message,
    riskOperation: 'backup.download',
    metadata: {
      reason: download.reason,
      reasonLabel: DOWNLOAD_REASONS[download.reason],
      sizeBytes: download.sizeBytes,
      environment: config.appEnvironment,
      downloadId: download.id,
      ipAddress: download.ipAddress,
    },
  });
}
