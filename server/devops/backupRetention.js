import { lstat, rm } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { pool } from '../db.js';
import { writeDevOpsAudit } from './backupService.js';

const backupDirectory = () => path.resolve(process.cwd(), config.backupDirectory);

const isInsideBackupDirectory = (storagePath) => {
  const relative = path.relative(backupDirectory(), path.resolve(storagePath));
  return relative && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative);
};

export const isoWeekKey = (date) => {
  const value = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = value.getUTCDay() || 7;
  value.setUTCDate(value.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(value.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((value - yearStart) / 86400000) + 1) / 7);
  return `${value.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
};

const calendarDate = (value, timezone = 'UTC') => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
};

export const selectRetention = (backups, policy) => {
  const candidates = backups
    .filter((backup) => backup.backup_type === 'scheduled' && backup.status === 'completed')
    .sort((left, right) => new Date(right.created_at) - new Date(left.created_at));
  const keep = new Set(candidates.filter((backup) => backup.is_protected).map((backup) => backup.id));
  const seenDaily = new Set();
  const seenWeekly = new Set();
  const seenMonthly = new Set();

  for (const backup of candidates) {
    const createdAt = new Date(backup.created_at);
    const day = calendarDate(createdAt, policy.timezone);
    const week = isoWeekKey(new Date(`${day}T00:00:00.000Z`));
    const month = day.slice(0, 7);
    if (seenDaily.size < policy.dailyRetention && !seenDaily.has(day)) {
      seenDaily.add(day);
      keep.add(backup.id);
    }
    if (seenWeekly.size < policy.weeklyRetention && !seenWeekly.has(week)) {
      seenWeekly.add(week);
      keep.add(backup.id);
    }
    if (seenMonthly.size < policy.monthlyRetention && !seenMonthly.has(month)) {
      seenMonthly.add(month);
      keep.add(backup.id);
    }
  }

  return {
    keepIds: keep,
    expired: candidates.filter((backup) => !keep.has(backup.id)),
  };
};

export async function applyScheduledBackupRetention(policy) {
  const correlationId = randomUUID();
  const { rows: backups } = await pool.query(
    `select id,file_name,storage_path,backup_type,status,is_protected,created_at
     from devops_backups
     where environment=$1 and backup_type='scheduled'`,
    [config.appEnvironment],
  );
  const result = selectRetention(backups, policy);
  await writeDevOpsAudit({
    correlationId,
    operation: 'backup.retention.started',
    status: 'started',
    message: 'Applicazione retention backup pianificati.',
    metadata: {
      examined: backups.length,
      dailyRetention: policy.dailyRetention,
      weeklyRetention: policy.weeklyRetention,
      monthlyRetention: policy.monthlyRetention,
    },
  });

  let deleted = 0;
  for (const backup of result.expired) {
    const storagePath = path.resolve(backup.storage_path);
    if (!isInsideBackupDirectory(storagePath)) {
      throw new Error('Percorso backup non valido per la retention.');
    }
    try {
      const fileStats = await lstat(storagePath);
      if (!fileStats.isFile() || fileStats.isSymbolicLink()) {
        throw new Error('Il backup registrato non è un file sicuro.');
      }
      await rm(storagePath);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await pool.query('delete from devops_backups where id=$1 and backup_type=\'scheduled\' and not is_protected', [backup.id]);
    deleted += 1;
  }

  await writeDevOpsAudit({
    correlationId,
    operation: 'backup.retention.success',
    status: 'success',
    message: 'Retention backup applicata.',
    metadata: {
      examined: backups.length,
      retained: result.keepIds.size,
      deleted,
    },
  });

  return { examined: backups.length, retained: result.keepIds.size, deleted };
}
