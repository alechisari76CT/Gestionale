import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import { readFile, stat, statfs } from 'node:fs/promises';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { pool } from '../db.js';

const execFileAsync = promisify(execFile);
const commandTimeout = 5000;
const normalizeStatus = (value) => value === true ? 'online' : value === false ? 'offline' : 'unknown';

const readCommandState = async (command, args, success = () => true) => {
  try {
    const { stdout } = await execFileAsync(command, args, { timeout: commandTimeout, windowsHide: true });
    return normalizeStatus(success(stdout));
  } catch {
    return 'unknown';
  }
};

const cpuSnapshot = () => {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total += Object.values(cpu.times).reduce((sum, value) => sum + value, 0);
  }
  return { idle, total, count: cpus.length };
};

const percent = (used, total) => total > 0 ? Math.round((used / total) * 1000) / 10 : 0;

export async function getBuildInformation() {
  const packagePath = path.resolve(process.cwd(), 'package.json');
  const packageData = JSON.parse(await readFile(packagePath, 'utf8'));
  let commit = process.env.APP_COMMIT || 'unknown';
  if (commit === 'unknown') {
    try {
      const { stdout } = await execFileAsync('git', ['rev-parse', '--short', 'HEAD'], {
        cwd: process.cwd(),
        timeout: commandTimeout,
      });
      commit = stdout.trim() || 'unknown';
    } catch {
      commit = 'unknown';
    }
  }
  let buildDate = process.env.APP_BUILD_DATE || null;
  try {
    if (!buildDate) {
      const indexPath = path.resolve(process.cwd(), 'dist', 'index.html');
      await readFile(indexPath, 'utf8');
      buildDate = new Date((await stat(indexPath)).mtime).toISOString();
    }
  } catch {
    buildDate = null;
  }
  return {
    version: process.env.APP_VERSION || packageData.version,
    commit,
    buildDate,
    environment: process.env.APP_ENVIRONMENT || process.env.NODE_ENV || 'development',
    node: process.versions.node,
  };
}

export async function getNormalizedResources() {
  const first = cpuSnapshot();
  await new Promise((resolve) => setTimeout(resolve, 250));
  const second = cpuSnapshot();
  const cpuTotalDelta = second.total - first.total;
  const cpuIdleDelta = second.idle - first.idle;
  const cpu = cpuTotalDelta > 0 ? percent(cpuTotalDelta - cpuIdleDelta, cpuTotalDelta) : 0;
  const memoryTotal = os.totalmem();
  const memoryUsed = memoryTotal - os.freemem();
  let disk = { usedPercent: 0, totalBytes: 0, usedBytes: 0, availableBytes: 0, status: 'unknown' };
  try {
    const stats = await statfs(process.cwd());
    const blockTotal = Number(stats.blocks * stats.bsize);
    const blockAvailable = Number(stats.bavail * stats.bsize);
    const blockUsed = blockTotal - blockAvailable;
    disk = {
      usedPercent: percent(blockUsed, blockTotal),
      totalBytes: blockTotal,
      usedBytes: blockUsed,
      availableBytes: blockAvailable,
      status: 'online',
    };
  } catch {
    disk = { ...disk, status: 'error' };
  }
  return {
    cpu,
    ram: {
      usedPercent: percent(memoryUsed, memoryTotal),
      totalBytes: memoryTotal,
      usedBytes: memoryUsed,
      freeBytes: os.freemem(),
    },
    disk,
    uptimeSeconds: Math.round(process.uptime()),
  };
}

export async function getNormalizedServices() {
  const [postgres, pm2, nginx] = await Promise.all([
    (async () => {
      try {
        const result = await pool.query('select 1 as healthy');
        return result.rows[0]?.healthy === 1 ? 'online' : 'offline';
      } catch {
        return 'offline';
      }
    })(),
    readCommandState('pm2', ['jlist'], (stdout) => {
      const list = JSON.parse(stdout || '[]');
      if (!Array.isArray(list) || !list.length) return false;
      const processName = process.env.PM2_PROCESS_NAME;
      const matched = processName ? list.filter((item) => item.name === processName) : list;
      return matched.some((item) => item.pm2_env?.status === 'online');
    }),
    readCommandState(process.platform === 'linux' ? 'systemctl' : 'nginx', process.platform === 'linux' ? ['is-active', 'nginx'] : ['-t'], (stdout) => process.platform === 'linux' ? stdout.trim() === 'active' : true),
  ]);
  return { postgres, pm2, nginx };
}

const workspaceArrayCount = async (key) => {
  const { rows: [row] } = await pool.query(
    'select value from workspace_data where workspace_id=$1 and key=$2',
    ['principale', key],
  );
  if (!row?.value) return 0;
  try {
    const parsed = JSON.parse(row.value);
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
};

export async function getNormalizedInventory(config) {
  const [
    users,
    dbSize,
    partyhouseClients,
    partyhouseBookings,
    partyhouseListino,
    partyhousePackages,
    warehouseProducts,
    warehouseMovements,
    warehouseSuppliers,
    externalServices,
    externalSuppliers,
    configurableProducts,
  ] = await Promise.all([
    pool.query('select count(*)::int count from users'),
    pool.query('select pg_database_size(current_database())::bigint size_bytes, current_database() name'),
    workspaceArrayCount('partyhouse-clients'),
    workspaceArrayCount('partyhouse-event-bookings'),
    workspaceArrayCount('partyhouse-listino'),
    workspaceArrayCount('partyhouse-packages'),
    workspaceArrayCount('warehouse-products'),
    workspaceArrayCount('warehouse-movements'),
    workspaceArrayCount('warehouse-suppliers'),
    workspaceArrayCount('external-services'),
    workspaceArrayCount('external-service-suppliers'),
    pool.query('select count(*)::int count from configurable_product_families where archived_at is null'),
  ]);

  const currentEnvironment = config.appEnvironment;
  const environments = {
    local: {
      configured: currentEnvironment === 'development' || currentEnvironment === 'local',
      url: process.env.LOCAL_APP_URL || 'http://127.0.0.1:5173',
      current: ['development', 'local'].includes(currentEnvironment),
    },
    production: {
      configured: Boolean(config.productionUrl),
      url: config.productionUrl || null,
      current: currentEnvironment === 'production',
    },
    staging: {
      configured: Boolean(config.stagingUrl),
      url: config.stagingUrl || null,
      current: currentEnvironment === 'staging',
    },
  };

  const backupDirectory = path.resolve(process.cwd(), config.backupDirectory);
  let backups = [];
  try {
    const entries = await readdir(backupDirectory, { withFileTypes: true });
    backups = (await Promise.all(entries
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const filePath = path.join(backupDirectory, entry.name);
        const fileStats = await stat(filePath);
        const extension = entry.name.toLowerCase();
        let type = 'archive';
        if (extension.endsWith('.dump') || extension.endsWith('.backup')) type = 'database';
        else if (extension.endsWith('.sql') || extension.endsWith('.sql.gz')) type = 'sql';
        else if (extension.endsWith('.zip') || extension.endsWith('.tar.gz')) type = 'snapshot';
        return {
          name: entry.name,
          type,
          date: fileStats.mtime.toISOString(),
          sizeBytes: fileStats.size,
        };
      })))
      .sort((a, b) => b.date.localeCompare(a.date));
  } catch {
    backups = [];
  }

  return {
    environments,
    database: {
      name: dbSize.rows[0]?.name || 'unknown',
      sizeBytes: Number(dbSize.rows[0]?.size_bytes || 0),
      partyhouse: {
        clients: partyhouseClients,
        bookings: partyhouseBookings,
        listinoItems: partyhouseListino,
        packages: partyhousePackages,
      },
      warehouse: {
        products: warehouseProducts,
        movements: warehouseMovements,
        suppliers: warehouseSuppliers,
      },
      externalServices: {
        services: externalServices,
        suppliers: externalSuppliers,
      },
      catalog: {
        products: configurableProducts.rows[0]?.count || 0,
      },
      system: {
        users: users.rows[0]?.count || 0,
      },
    },
    backups,
  };
}
