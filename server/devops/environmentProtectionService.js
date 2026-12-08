import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const PROTECTED_ENVIRONMENT_KEYS = Object.freeze([
  'DATABASE_URL',
  'VITE_API_URL',
  'CORS_ORIGIN',
  'JWT_SECRET',
  'ADMIN_USERNAME',
  'ADMIN_PASSWORD',
]);

const checksum = (value) => createHash('sha256').update(value).digest('hex');

export const parseEnvironment = (text) => {
  const values = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/);
    if (!match) continue;
    values[match[1]] = match[2];
  }
  return values;
};

export const environmentFingerprint = (text) => {
  const values = parseEnvironment(text);
  return {
    fileChecksumSha256: checksum(text),
    protectedValues: Object.fromEntries(
      PROTECTED_ENVIRONMENT_KEYS.map((key) => [key, checksum(values[key] || '')]),
    ),
  };
};

export class EnvironmentProtectionError extends Error {
  constructor(message, code = 'PRODUCTION_ENVIRONMENT_CHANGED') {
    super(message);
    this.name = 'EnvironmentProtectionError';
    this.code = code;
  }
}

export async function protectEnvironment(workspaceRoot, operationId = randomUUID()) {
  const environmentPath = path.join(workspaceRoot, '.env');
  const environmentStats = await stat(environmentPath).catch(() => null);
  if (!environmentStats?.isFile()) {
    throw new EnvironmentProtectionError(
      'Il file di configurazione server non è presente; aggiornamento annullato.',
      'PRODUCTION_ENVIRONMENT_MISSING',
    );
  }
  const text = await readFile(environmentPath, 'utf8');
  const missing = PROTECTED_ENVIRONMENT_KEYS.filter((key) => !(key in parseEnvironment(text)));
  if (missing.length) {
    throw new EnvironmentProtectionError(
      `Configurazione server incompleta: ${missing.join(', ')}. Aggiornamento annullato.`,
      'PRODUCTION_ENVIRONMENT_INCOMPLETE',
    );
  }
  const backupDirectory = path.join(workspaceRoot, '.local', 'environment-backups');
  await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
  const safeOperationId = String(operationId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  const backupPath = path.join(
    backupDirectory,
    `.env.${new Date().toISOString().replace(/[:.]/g, '-')}.${safeOperationId}`,
  );
  await copyFile(environmentPath, backupPath);
  await import('node:fs/promises').then(({ chmod }) => chmod(backupPath, 0o600));
  return {
    environmentPath,
    backupPath,
    fingerprint: environmentFingerprint(text),
  };
}

export async function verifyProtectedEnvironment(protection) {
  const current = await readFile(protection.environmentPath, 'utf8').catch(() => null);
  if (current === null) {
    throw new EnvironmentProtectionError(
      'Il file di configurazione server è stato rimosso; aggiornamento annullato.',
      'PRODUCTION_ENVIRONMENT_REMOVED',
    );
  }
  const fingerprint = environmentFingerprint(current);
  const unchanged = fingerprint.fileChecksumSha256 === protection.fingerprint.fileChecksumSha256
    && PROTECTED_ENVIRONMENT_KEYS.every((key) =>
      fingerprint.protectedValues[key] === protection.fingerprint.protectedValues[key]
    );
  if (!unchanged) {
    throw new EnvironmentProtectionError(
      'La configurazione server protetta è cambiata; aggiornamento annullato.',
      'PRODUCTION_ENVIRONMENT_CHANGED',
    );
  }
  return { unchanged: true, verifiedKeys: [...PROTECTED_ENVIRONMENT_KEYS] };
}

export async function restoreProtectedEnvironment(protection) {
  const backup = await readFile(protection.backupPath).catch(() => null);
  if (backup === null) {
    throw new EnvironmentProtectionError(
      'Backup del file di configurazione non disponibile.',
      'PRODUCTION_ENVIRONMENT_BACKUP_MISSING',
    );
  }
  const temporaryPath = `${protection.environmentPath}.restore-${randomUUID()}`;
  await writeFile(temporaryPath, backup, { mode: 0o600 });
  await rename(temporaryPath, protection.environmentPath);
  return verifyProtectedEnvironment(protection);
}

