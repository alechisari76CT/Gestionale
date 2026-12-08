import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = os.homedir();
const candidatePaths = [
  path.join(home, '.local', 'gestionale-postgresql19', 'bin'),
  '/opt/homebrew/opt/postgresql@19/bin',
  '/usr/local/opt/postgresql@19/bin',
  ...[19, 18, 17, 16, 15, 14].map((version) => `/Library/PostgreSQL/${version}/bin`),
  '/opt/homebrew/bin',
  '/usr/local/bin',
];

export const resolvePostgresTool = (tool, configuredPath = '') => {
  if (configuredPath) return configuredPath;
  for (const directory of candidatePaths) {
    const candidate = path.join(directory, tool);
    if (existsSync(candidate)) return candidate;
  }
  return tool;
};

export const postgresToolEnvironment = (toolPath, environment = process.env) => {
  const resolved = path.dirname(path.dirname(toolPath));
  const libraryDirectory = path.join(resolved, 'lib');
  if (!existsSync(libraryDirectory)) return { ...environment };
  const libraryKey = process.platform === 'darwin' ? 'DYLD_LIBRARY_PATH' : 'LD_LIBRARY_PATH';
  return {
    ...environment,
    [libraryKey]: [libraryDirectory, environment[libraryKey]].filter(Boolean).join(path.delimiter),
  };
};

