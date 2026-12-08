import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { pool } from '../db.js';
import { createDatabaseBackup, writeDevOpsAudit } from './backupService.js';
import { applyScheduledBackupRetention } from './backupRetention.js';

const SCHEDULER_LOCK_ID = '817246391025';
const SCHEDULER_ID = 1;
let timer = null;
let ticking = false;

const dateParts = (date, timezone) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  return Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)]));
};

const zonedDateTimeToUtc = (date, time, timezone) => {
  const [hour, minute] = time.split(':').map(Number);
  let timestamp = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hour, minute, 0);
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const observed = dateParts(new Date(timestamp), timezone);
    const observedAsUtc = Date.UTC(observed.year, observed.month - 1, observed.day, observed.hour, observed.minute, 0);
    const desiredAsUtc = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hour, minute, 0);
    timestamp += desiredAsUtc - observedAsUtc;
  }
  return new Date(timestamp);
};

export const calculateNextRun = (now, time, timezone) => {
  const currentParts = dateParts(now, timezone);
  const today = new Date(Date.UTC(currentParts.year, currentParts.month - 1, currentParts.day));
  const currentDay = zonedDateTimeToUtc(today, time, timezone);
  if (currentDay > now) return currentDay;
  const tomorrow = new Date(today);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  return zonedDateTimeToUtc(tomorrow, time, timezone);
};

const validateSchedule = ({ time, timezone, dailyRetention, weeklyRetention, monthlyRetention }) => {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new Error('Orario backup automatico non valido.');
  }
  try {
    new Intl.DateTimeFormat('it-IT', { timeZone: timezone }).format();
  } catch {
    throw new Error('Timezone backup automatico non valida.');
  }
  if ([dailyRetention, weeklyRetention, monthlyRetention].some((value) => !Number.isInteger(value) || value < 0)) {
    throw new Error('Retention backup automatico non valida.');
  }
};

const configuredPolicy = () => ({
  enabled: Boolean(config.backupScheduleEnabled),
  time: String(config.backupScheduleTime),
  timezone: String(config.backupScheduleTimezone),
  dailyRetention: Number(config.backupDailyRetention),
  weeklyRetention: Number(config.backupWeeklyRetention),
  monthlyRetention: Number(config.backupMonthlyRetention),
});

export async function initializeBackupScheduler() {
  const policy = configuredPolicy();
  validateSchedule(policy);
  const nextRunAt = policy.enabled ? calculateNextRun(new Date(), policy.time, policy.timezone) : null;
  await pool.query(
    `insert into devops_backup_schedules
      (id,environment,enabled,timezone,schedule_time,daily_retention,weekly_retention,monthly_retention,next_run_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     on conflict (id) do update set
       environment=excluded.environment,
       enabled=excluded.enabled,
       timezone=excluded.timezone,
       schedule_time=excluded.schedule_time,
       daily_retention=excluded.daily_retention,
       weekly_retention=excluded.weekly_retention,
       monthly_retention=excluded.monthly_retention,
       next_run_at=excluded.next_run_at,
       updated_at=now()`,
    [
      SCHEDULER_ID,
      config.appEnvironment,
      policy.enabled,
      policy.timezone,
      policy.time,
      policy.dailyRetention,
      policy.weeklyRetention,
      policy.monthlyRetention,
      nextRunAt,
    ],
  );
  if (timer) clearInterval(timer);
  if (policy.enabled) {
    timer = setInterval(tickBackupScheduler, 30000);
    timer.unref?.();
    queueMicrotask(tickBackupScheduler);
  }
  return getBackupScheduleStatus();
}

export function stopBackupScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}

export async function getBackupScheduleStatus() {
  const { rows: [schedule] } = await pool.query(
    `select s.*, b.created_at as last_backup_at, b.integrity_status as last_backup_integrity
     from devops_backup_schedules s
     left join devops_backups b on b.id=s.last_run_backup_id
     where s.id=$1`,
    [SCHEDULER_ID],
  );
  const { rows: [counts] } = await pool.query(
    `select count(*)::int as retained_count
     from devops_backups
     where environment=$1 and backup_type='scheduled' and status='completed'`,
    [config.appEnvironment],
  );
  if (!schedule) return null;
  return {
    enabled: schedule.enabled,
    timezone: schedule.timezone,
    scheduleTime: schedule.schedule_time,
    nextRunAt: schedule.next_run_at,
    lastAttemptAt: schedule.last_attempt_at,
    lastSuccessAt: schedule.last_success_at,
    lastAutomaticBackupAt: schedule.last_backup_at,
    lastStatus: schedule.last_status,
    lastError: schedule.last_error,
    retainedBackupCount: counts?.retained_count || 0,
    retention: {
      daily: schedule.daily_retention,
      weekly: schedule.weekly_retention,
      monthly: schedule.monthly_retention,
    },
  };
}

async function updateScheduleAttempt(schedule, client) {
  const now = new Date();
  const local = dateParts(now, schedule.timezone);
  const localDate = `${local.year}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`;
  await client.query(
    `update devops_backup_schedules
     set last_attempt_at=$2,last_attempt_date=$3,last_status='running',
         last_error=null,next_run_at=$4,updated_at=now()
     where id=$1`,
    [
      SCHEDULER_ID,
      now,
      localDate,
      calculateNextRun(now, schedule.schedule_time, schedule.timezone),
    ],
  );
}

export async function tickBackupScheduler() {
  if (ticking) return;
  ticking = true;
  const client = await pool.connect();
  let acquired = false;
  try {
    const { rows: [lock] } = await client.query('select pg_try_advisory_lock($1::bigint) as acquired', [SCHEDULER_LOCK_ID]);
    acquired = Boolean(lock?.acquired);
    if (!acquired) return;
    const { rows: [schedule] } = await client.query('select * from devops_backup_schedules where id=$1', [SCHEDULER_ID]);
    if (!schedule?.enabled) return;
    const now = new Date();
    const local = dateParts(now, schedule.timezone);
    const localMinute = `${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`;
    if (localMinute !== schedule.schedule_time) return;
    const localDate = `${local.year}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`;
    const previousDate = schedule.last_attempt_date ? String(schedule.last_attempt_date).slice(0, 10) : null;
    if (previousDate === localDate) return;
    await updateScheduleAttempt(schedule, client);
    const backup = await createDatabaseBackup({ backupType: 'scheduled' });
    const retention = await applyScheduledBackupRetention({
      dailyRetention: schedule.daily_retention,
      weeklyRetention: schedule.weekly_retention,
      monthlyRetention: schedule.monthly_retention,
      timezone: schedule.timezone,
    });
    await client.query(
      `update devops_backup_schedules
       set last_success_at=now(),last_status='success',last_error=null,
           last_run_backup_id=$2,updated_at=now()
       where id=$1`,
      [SCHEDULER_ID, backup.id],
    );
    await writeDevOpsAudit({
      correlationId: randomUUID(),
      operation: 'backup.scheduler.success',
      backupId: backup.id,
      status: 'success',
      message: 'Backup automatico completato.',
      metadata: { backupType: 'scheduled', retention },
    });
  } catch (error) {
    const message = error?.code === 'PG_DUMP_UNAVAILABLE'
      ? 'Backup automatico non eseguito: pg_dump non disponibile.'
      : 'Backup automatico non riuscito.';
    await client.query(
      `update devops_backup_schedules
       set last_status='error',last_error=$2,updated_at=now()
       where id=$1`,
      [SCHEDULER_ID, message],
    ).catch(() => {});
    await writeDevOpsAudit({
      correlationId: randomUUID(),
      operation: 'backup.scheduler.error',
      status: 'error',
      message,
      metadata: { code: error?.code || 'SCHEDULED_BACKUP_FAILED' },
    }).catch(() => {});
  } finally {
    if (acquired) await client.query('select pg_advisory_unlock($1::bigint)', [SCHEDULER_LOCK_ID]).catch(() => {});
    client.release();
    ticking = false;
  }
}
