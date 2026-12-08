import path from 'node:path';

export const PACKAGE_REQUIRED_FILES = ['package.json', 'package-lock.json'];

const exactFiles = new Set([
  'package.json',
  'package-lock.json',
  'index.html',
  '.publish-manifest.json',
]);

const allowedConfig = /^(vite|ecosystem)\.config\.(?:js|cjs|mjs|ts)$/;
const allowedDirectories = ['src', 'server', 'public', 'scripts'];
const forbiddenSegments = new Set(['node_modules', 'dist', '.git', '.local', 'backup', 'backups', 'uploads', 'cache', 'logs', 'tmp', 'temp']);
const forbiddenFile = /(?:^\.env(?:\.|$)|\.(?:dump|gz|log|pem|key|p12|sqlite|db)$|credentials|secrets?)/i;

export const normalizePackagePath = (value) => {
  const raw = String(value || '').replaceAll('\\', '/');
  if (raw.startsWith('/')) throw new Error('Percorso package non consentito.');
  const withoutDotPrefix = raw.replace(/^\.\//, '');
  const normalized = path.posix.normalize(withoutDotPrefix);
  if (!withoutDotPrefix || normalized === '.' || normalized.startsWith('../') || normalized.includes('/../') || path.posix.isAbsolute(withoutDotPrefix)) {
    throw new Error('Percorso package non consentito.');
  }
  return normalized;
};

export const isAllowedPackagePath = (value) => {
  let normalized;
  try {
    normalized = normalizePackagePath(value);
  } catch {
    return false;
  }
  const segments = normalized.split('/');
  if (segments.some((segment) => forbiddenSegments.has(segment.toLowerCase()))
    || segments.some((segment) => forbiddenFile.test(segment))) return false;
  if (exactFiles.has(normalized) || allowedConfig.test(normalized)) return true;
  return allowedDirectories.some((directory) => normalized === directory || normalized.startsWith(`${directory}/`));
};

export const packageRootEntries = (entries) => entries
  .filter((entry) => isAllowedPackagePath(entry.name))
  .map((entry) => entry.name)
  .sort();
