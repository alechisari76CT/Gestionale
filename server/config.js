import 'dotenv/config';
import { resolvePostgresTool } from './devops/postgresTools.js';

export const config = {
  port: Number(process.env.PORT || 3001),
  databaseUrl: process.env.DATABASE_URL || 'postgresql://gestionale:gestionale@127.0.0.1:5432/gestionale',
  jwtSecret: process.env.JWT_SECRET || '',
  corsOrigin: process.env.CORS_ORIGIN || 'http://127.0.0.1:5173',
  adminUsername: process.env.ADMIN_USERNAME || 'RE',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  appEnvironment: process.env.APP_ENVIRONMENT || process.env.NODE_ENV || 'development',
  productionUrl: process.env.PRODUCTION_URL || '',
  stagingUrl: process.env.STAGING_URL || '',
  backupDirectory: process.env.BACKUP_DIRECTORY || 'backups',
  pgDumpBin: resolvePostgresTool('pg_dump', process.env.PG_DUMP_BIN),
  pgRestoreBin: resolvePostgresTool('pg_restore', process.env.PG_RESTORE_BIN),
  backupScheduleEnabled: process.env.DEVOPS_BACKUP_SCHEDULE_ENABLED !== 'false',
  backupScheduleTime: process.env.DEVOPS_BACKUP_SCHEDULE_TIME || '02:00',
  backupScheduleTimezone: process.env.DEVOPS_BACKUP_SCHEDULE_TIMEZONE || 'Europe/Rome',
  backupDailyRetention: Number(process.env.DEVOPS_BACKUP_DAILY_RETENTION || 7),
  backupWeeklyRetention: Number(process.env.DEVOPS_BACKUP_WEEKLY_RETENTION || 4),
  backupMonthlyRetention: Number(process.env.DEVOPS_BACKUP_MONTHLY_RETENTION || 6),
  restoreTestDatabasePrefix: process.env.DEVOPS_RESTORE_TEST_PREFIX || 'gestionale_restore_test_',
  restoreTestTimeoutMs: Number(process.env.DEVOPS_RESTORE_TEST_TIMEOUT_MS || 300000),
  deployWorkspace: process.env.DEVOPS_DEPLOY_WORKSPACE || '.local/devops-releases',
  deployPm2Process: process.env.PM2_PROCESS_NAME || 'gestionale',
  deployHealthUrl: process.env.DEVOPS_HEALTH_URL || `http://127.0.0.1:${process.env.PORT || 3001}/api/health`,
  deployHealthAttempts: Number(process.env.DEVOPS_HEALTH_ATTEMPTS || 10),
  deployHealthIntervalMs: Number(process.env.DEVOPS_HEALTH_INTERVAL_MS || 2000),
  deployCommandTimeoutMs: Number(process.env.DEVOPS_DEPLOY_COMMAND_TIMEOUT_MS || 900000),
  deployRunnerMode: process.env.DEVOPS_DEPLOY_RUNNER_MODE || 'production',
  productionDevOpsUrl: process.env.PRODUCTION_DEVOPS_URL || (process.env.APP_ENVIRONMENT === 'production' ? '' : 'http://partyservice.it'),
  publishUploadSecret: process.env.DEVOPS_UPLOAD_SECRET || '',
  publishMaxCompressedBytes: Number(process.env.DEVOPS_UPLOAD_MAX_BYTES || 157286400),
  publishMaxUncompressedBytes: Number(process.env.DEVOPS_UPLOAD_MAX_UNCOMPRESSED_BYTES || 524288000),
  publishTicketTtlMinutes: Number(process.env.DEVOPS_UPLOAD_TICKET_TTL_MINUTES || 15),
  publishEnabled: process.env.DEVOPS_PUBLISH_ENABLED !== 'false',
  restoreDatabasePrefix: process.env.DEVOPS_RESTORE_DATABASE_PREFIX || 'gestionale_restore_stage_',
  restoreRecoveryPrefix: process.env.DEVOPS_RESTORE_RECOVERY_PREFIX || 'gestionale_recovery_',
};

if (!config.jwtSecret) {
  throw new Error('JWT_SECRET mancante. Configuralo nel file .env.');
}
