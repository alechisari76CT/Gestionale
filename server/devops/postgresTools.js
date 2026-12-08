import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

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

export const postgresMajorVersion = (value) => {
  const match = String(value || '').match(/(?:PostgreSQL\)?\s*)?(\d+)(?:\.\d+)?/i);
  return match ? Number(match[1]) : null;
};

const execute = async (command, args, timeout = 10000) => {
  const { stdout } = await execFileAsync(command, args, {
    timeout,
    windowsHide: true,
    maxBuffer: 1024 * 1024,
  });
  return stdout.trim();
};

const executableMajorVersion = async (toolPath) => {
  const { stdout } = await execFileAsync(toolPath, ['--version'], {
    env: postgresToolEnvironment(toolPath, process.env),
    timeout: 10000,
    windowsHide: true,
    maxBuffer: 1024 * 1024,
  });
  return postgresMajorVersion(stdout.trim());
};

const dockerPostgresContainers = async () => {
  let output;
  try {
    output = await execute('docker', ['ps', '--format', '{{.Names}}|{{.Image}}']);
  } catch {
    return [];
  }
  return output.split(/\r?\n/).filter(Boolean).map((line) => {
    const [name, image] = line.split('|');
    return { name, image };
  }).filter(({ name, image }) => name && /postgres/i.test(image));
};

const dockerContainerPublishesPort = async (container, databasePort) => {
  try {
    const output = await execute('docker', ['port', container, '5432/tcp']);
    return output.split(/\r?\n/).some((entry) =>
      entry.trim().endsWith(`:${databasePort}`)
    );
  } catch {
    return false;
  }
};

export const resolvePostgresCommand = async ({
  tool,
  serverVersion,
  toolPath,
  databaseUrl,
  dockerExec = execute,
  hostVersion = null,
  containers = null,
  containerPortMatches = dockerContainerPublishesPort,
} = {}) => {
  const expectedMajor = postgresMajorVersion(serverVersion);
  if (!expectedMajor) throw new Error('Versione server PostgreSQL non valida.');

  try {
    const resolvedHostVersion = hostVersion === null
      ? await executableMajorVersion(toolPath)
      : postgresMajorVersion(hostVersion);
    if (resolvedHostVersion === expectedMajor) {
      return {
        mode: 'host',
        command: toolPath,
        prefixArgs: [],
        expectedMajor,
      };
    }
  } catch {
    // Continue with Docker discovery when the host binary is unavailable.
  }

  const url = new URL(databaseUrl);
  if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
    throw new Error(`Nessun ${tool} compatibile con PostgreSQL ${expectedMajor} per il database remoto.`);
  }
  const databasePort = url.port || '5432';
  const discoveredContainers = containers === null
    ? await dockerPostgresContainers()
    : containers;
  for (const container of discoveredContainers) {
    if (!await containerPortMatches(container.name, databasePort)) continue;
    try {
      const version = postgresMajorVersion(
        await dockerExec('docker', ['exec', container.name, tool, '--version']),
      );
      if (version === expectedMajor) {
        return {
          mode: 'docker',
          container: container.name,
          command: 'docker',
          prefixArgs: [
            'exec',
            '-i',
            '-e', 'PGPASSWORD',
            '-e', 'PGUSER',
            '-e', 'PGDATABASE',
            container.name,
          ],
          expectedMajor,
        };
      }
    } catch {
      // Try another matching PostgreSQL container.
    }
  }
  throw new Error(`Nessun ${tool} della stessa versione del server PostgreSQL ${expectedMajor}.`);
};

export const commandEnvironment = (resolved, databaseEnvironment) => {
  if (resolved.mode !== 'docker') {
    return postgresToolEnvironment(resolved.command, databaseEnvironment);
  }
  return { ...databaseEnvironment };
};

export const commandArguments = (resolved, tool, args) => resolved.mode === 'docker'
  ? [
      ...resolved.prefixArgs,
      tool,
      ...args.filter((arg) =>
        !arg.startsWith('--host=')
        && !arg.startsWith('--port=')
      ),
    ]
  : [...resolved.prefixArgs, ...args];

