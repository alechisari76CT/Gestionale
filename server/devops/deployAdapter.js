import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, rm, stat, cp, rename, readdir, copyFile, chmod } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { pipeline } from 'node:stream/promises';
import { config } from '../config.js';
import { protectEnvironment, restoreProtectedEnvironment, verifyProtectedEnvironment } from './environmentProtectionService.js';

const execFileAsync = promisify(execFile);
const allowedCommands = new Set(['git', 'tar', 'unzip', 'node', 'npm', 'pm2']);
const excludedTopLevel = new Set(['.git', '.local', 'backups', 'uploads', '.env', '.env.local', '.publish-manifest.json']);

export class DeployAdapterError extends Error {
  constructor(message, code = 'DEPLOY_STEP_FAILED') {
    super(message);
    this.name = 'DeployAdapterError';
    this.code = code;
  }
}

const run = async (command, args, options = {}) => {
  if (!allowedCommands.has(command)) throw new DeployAdapterError('Comando deploy non autorizzato.', 'DEPLOY_COMMAND_FORBIDDEN');
  try {
    const result = await execFileAsync(command, args, {
      cwd: options.cwd || process.cwd(),
      timeout: options.timeout || config.deployCommandTimeoutMs,
      env: options.env || process.env,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });
    return { stdoutLength: result.stdout.length, stderrLength: result.stderr.length };
  } catch (error) {
    if (error.code === 'ENOENT') throw new DeployAdapterError(`${command} non disponibile sul server.`, `${command.toUpperCase()}_UNAVAILABLE`);
    if (error.killed) throw new DeployAdapterError('Step deploy terminato per timeout.', 'DEPLOY_STEP_TIMEOUT');
    throw new DeployAdapterError(`Step deploy non riuscito: ${command}.`, 'DEPLOY_STEP_FAILED');
  }
};

const checksumDirectoryMarker = async (directory) => {
  const indexPath = path.join(directory, 'dist', 'index.html');
  const stats = await stat(indexPath);
  const hash = createHash('sha256');
  await pipeline(createReadStream(indexPath), hash);
  return `${hash.digest('hex')}:${stats.size}`;
};

const softwareEntries = async (directory) => (await readdir(directory))
  .filter((entry) => !excludedTopLevel.has(entry))
  .sort();

const trackedEntries = async (workspaceRoot) => {
  const { stdout } = await execFileAsync('git', ['ls-files', '-z'], {
    cwd: workspaceRoot,
    timeout: 10000,
    windowsHide: true,
  });
  const topLevel = new Set(['node_modules']);
  for (const file of stdout.split('\0').filter(Boolean)) {
    const first = file.split('/')[0];
    if (!excludedTopLevel.has(first)) topLevel.add(first);
  }
  return [...topLevel].sort();
};

const copyEntries = async (source, destination, entries) => {
  for (const entry of entries) {
    const staged = path.join(source, entry);
    try {
      const sourceStats = await stat(staged);
      if (!sourceStats) continue;
      const target = path.join(destination, entry);
      const swap = `${target}.deploy-swap`;
      const old = `${target}.deploy-old`;
      await rm(swap, { recursive: true, force: true });
      await cp(staged, swap, { recursive: true, force: true });
      await rm(old, { recursive: true, force: true });
      await rename(target, old).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
      await rename(swap, target);
      await rm(old, { recursive: true, force: true });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
};

export async function createProductionAdapter(overrides = {}) {
  const workspaceRoot = path.resolve(process.cwd());
  const releasesRoot = path.resolve(workspaceRoot, config.deployWorkspace);
  await mkdir(releasesRoot, { recursive: true });
  const pm2Process = overrides.pm2Process || config.deployPm2Process;
  const healthUrl = overrides.healthUrl || config.deployHealthUrl;
  let environmentProtection;
  return {
    workspaceRoot,
    releasesRoot,
    async verifyRelease(commitSha) {
      if (overrides.uploadedArchivePath) {
        if (!(await stat(overrides.uploadedArchivePath)).isFile()) throw new DeployAdapterError('Package upload non disponibile.', 'PUBLISH_PACKAGE_MISSING');
        return;
      }
      if (!/^[0-9a-f]{40}$/i.test(commitSha)) throw new DeployAdapterError('Commit release non valido.', 'DEPLOY_COMMIT_INVALID');
      await run('git', ['cat-file', '-e', `${commitSha}^{commit}`], { timeout: 10000 });
    },
    async prepareRelease(commitSha, jobId) {
      const releaseDir = await mkdtemp(path.join(releasesRoot, `job-${jobId.slice(0, 8)}-`));
      if (overrides.uploadedArchivePath) {
        await run('unzip', ['-q', overrides.uploadedArchivePath, '-d', releaseDir], { timeout: 120000 });
        return releaseDir;
      }
      const archivePath = path.join(releaseDir, 'release.tar');
      await run('git', ['archive', '--format=tar', `--output=${archivePath}`, commitSha], { timeout: 60000 });
      await run('tar', ['-xf', archivePath, '-C', releaseDir], { timeout: 60000 });
      await rm(archivePath, { force: true });
      return releaseDir;
    },
    async installAndTest(releaseDir) {
      const environmentPath = path.join(workspaceRoot, '.env');
      const environment = await stat(environmentPath).catch(() => null);
      if (environment?.isFile()) {
        await copyFile(environmentPath, path.join(releaseDir, '.env'));
        await chmod(path.join(releaseDir, '.env'), 0o600);
      }
      await run('npm', ['ci', '--ignore-scripts=false'], { cwd: releaseDir });
      await run('npm', ['test'], { cwd: releaseDir });
      await run('npm', ['run', 'build'], { cwd: releaseDir });
      await rm(path.join(releaseDir, '.env'), { force: true });
      return checksumDirectoryMarker(releaseDir);
    },
    async validateStaging(releaseDir) {
      const required = ['package.json', 'package-lock.json', path.join('server', 'server.js'), path.join('dist', 'index.html')];
      for (const relative of required) {
        const item = await stat(path.join(releaseDir, relative)).catch(() => null);
        if (!item?.isFile()) throw new DeployAdapterError(`Artefatto staging mancante: ${relative}.`, 'DEPLOY_STAGING_INVALID');
      }
      await run('node', ['--check', 'server/server.js'], { cwd: releaseDir });
      return { valid: true, artifacts: required.length };
    },
    async snapshotCurrent(jobId) {
      environmentProtection = await protectEnvironment(workspaceRoot, jobId);
      await verifyProtectedEnvironment(environmentProtection);
      const snapshotDir = await mkdtemp(path.join(releasesRoot, `snapshot-${jobId.slice(0, 8)}-`));
      await copyEntries(workspaceRoot, snapshotDir, await softwareEntries(workspaceRoot));
      return snapshotDir;
    },
    async activateRelease(releaseDir, target = workspaceRoot) {
      await copyEntries(releaseDir, target, await softwareEntries(releaseDir));
    },
    async verifyConfiguration() {
      if (!environmentProtection) throw new DeployAdapterError('Protezione configurazione non inizializzata.', 'PRODUCTION_ENVIRONMENT_NOT_PROTECTED');
      return verifyProtectedEnvironment(environmentProtection);
    },
    async restoreConfiguration() {
      if (!environmentProtection) return { restored: false };
      return restoreProtectedEnvironment(environmentProtection);
    },
    async reloadPm2() {
      if (overrides.skipPm2 === true) return;
      if (!pm2Process) throw new DeployAdapterError('PM2_PROCESS_NAME non configurato.', 'PM2_PROCESS_UNCONFIGURED');
      await run('pm2', ['reload', pm2Process, '--update-env'], { timeout: 120000 });
    },
    async healthCheck() {
      for (let attempt = 1; attempt <= config.deployHealthAttempts; attempt += 1) {
        try {
          const response = await fetch(healthUrl, { signal: AbortSignal.timeout(5000) });
          const body = await response.json().catch(() => ({}));
          if (response.ok && body.status === 'ok') {
            const loginUrl = new URL('/api/auth/login', healthUrl);
            const loginResponse = await fetch(loginUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ username: '__health_check__', password: randomUUID() }),
              signal: AbortSignal.timeout(5000),
            });
            if (loginResponse.status === 401) {
              return { healthy: true, loginEndpoint: true, attempts: attempt };
            }
          }
        } catch {
          // Retry after PM2 reload.
        }
        if (attempt < config.deployHealthAttempts) {
          await new Promise((resolve) => setTimeout(resolve, config.deployHealthIntervalMs));
        }
      }
      throw new DeployAdapterError('Health check applicazione fallito.', 'DEPLOY_HEALTH_CHECK_FAILED');
    },
    async cleanup(directory) {
      await rm(directory, { recursive: true, force: true });
    },
  };
}

export async function createSimulationAdapter({
  failHealthCheck = false,
  failPm2 = false,
  failRecoveryHealth = false,
} = {}) {
  const calls = [];
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'gestionale-deploy-test-'));
  const releaseDir = path.join(temporaryRoot, 'release');
  const snapshotDir = path.join(temporaryRoot, 'snapshot');
  await mkdir(releaseDir, { recursive: true });
  await mkdir(snapshotDir, { recursive: true });
  return {
    calls,
    releaseDir,
    snapshotDir,
    async verifyRelease() { calls.push('verifyRelease'); },
    async prepareRelease() { calls.push('prepareRelease'); return releaseDir; },
    async installAndTest() { calls.push('installAndTest'); return 'simulation-fingerprint'; },
    async validateStaging() { calls.push('validateStaging'); return { valid: true, artifacts: 4 }; },
    async snapshotCurrent() { calls.push('snapshotCurrent'); return snapshotDir; },
    async activateRelease(directory) { calls.push(directory === snapshotDir ? 'rollbackRelease' : 'activateRelease'); },
    async verifyConfiguration() { calls.push('verifyConfiguration'); return { unchanged: true }; },
    async restoreConfiguration() { calls.push('restoreConfiguration'); return { unchanged: true }; },
    async reloadPm2() {
      calls.push('reloadPm2');
      if (failPm2 && calls.filter((call) => call === 'reloadPm2').length === 1) {
        throw new DeployAdapterError('PM2 simulato fallito.', 'PM2_RELOAD_FAILED');
      }
    },
    async healthCheck() {
      calls.push('healthCheck');
      const recovering = calls.includes('rollbackRelease');
      if (failHealthCheck && !recovering) throw new DeployAdapterError('Health check simulato fallito.', 'DEPLOY_HEALTH_CHECK_FAILED');
      if (failRecoveryHealth && recovering) throw new DeployAdapterError('Health recovery simulato fallito.', 'DEPLOY_RECOVERY_HEALTH_FAILED');
      return { healthy: true, attempts: 1 };
    },
    async cleanup(directory) {
      calls.push('cleanup');
      await rm(directory, { recursive: true, force: true });
    },
  };
}
