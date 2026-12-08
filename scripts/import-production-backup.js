#!/usr/bin/env node
import 'dotenv/config';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { createGzip, createGunzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import readline from 'node:readline/promises';
import process from 'node:process';
import pg from 'pg';

const { Pool } = pg;
const inputPath = process.argv[2];
const databaseUrl = process.env.DATABASE_URL || 'postgresql://gestionale:gestionale@127.0.0.1:55432/postgres';

const askFile = async () => {
  if (inputPath) return inputPath;
  const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return String(await terminal.question('Percorso completo del file .dump.gz: ')).trim();
  } finally {
    terminal.close();
  }
};

const sha256 = async (filePath) => {
  const hash = createHash('sha256');
  await pipeline(createReadStream(filePath), hash);
  return hash.digest('hex');
};

const run = (command, args, env) => new Promise((resolve, reject) => {
  const child = spawn(command, args, {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  });
  let stderrBytes = 0;
  child.stderr.on('data', (chunk) => {
    stderrBytes += chunk.length;
    if (stderrBytes > 16384) child.kill('SIGTERM');
  });
  child.once('error', reject);
  child.once('close', (code, signal) => code === 0
    ? resolve()
    : reject(new Error(`${command} terminato con errore (${code ?? signal}).`)));
});

const postgresEnvironment = (url, database = null) => {
  const environment = {
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: database || decodeURIComponent(url.pathname.replace(/^\//, '')),
  };
  if (url.searchParams.get('sslmode')) environment.PGSSLMODE = url.searchParams.get('sslmode');
  return environment;
};

const connectionUrl = (url, database) => {
  const copy = new URL(url);
  copy.pathname = `/${database}`;
  return copy.toString();
};

const quoteIdentifier = (name) => {
  if (!/^[a-z0-9_]+$/i.test(name)) throw new Error('Nome database locale non valido.');
  return `"${name}"`;
};

const counts = async (databasePool) => {
  const { rows: [row] } = await databasePool.query(
    `select
      (select count(*)::int from users) users,
      (select count(*)::int from workspace_data) workspace_data,
      (select count(*)::int from configurable_product_families) configurable_product_families,
      (select count(*)::int from configurable_orders) configurable_orders`,
  );
  return row;
};

const validateLocalDatabase = async (databasePool) => {
  const required = ['users', 'workspace_data', 'configurable_product_families', 'configurable_orders'];
  const { rows } = await databasePool.query(
    `select tablename from pg_tables where schemaname='public'`,
  );
  const tables = new Set(rows.map((row) => row.tablename));
  const missing = required.filter((table) => !tables.has(table));
  if (missing.length) throw new Error(`Schema incompleto; tabelle mancanti: ${missing.join(', ')}`);
  const { rows: invalidForeignKeys } = await databasePool.query(
    `select conname from pg_constraint where contype='f' and not convalidated`,
  );
  if (invalidForeignKeys.length) throw new Error('Sono presenti vincoli foreign key non validi.');
  return counts(databasePool);
};

const main = async () => {
  const sourceFile = path.resolve(await askFile());
  const sourceStats = await stat(sourceFile).catch(() => null);
  if (!sourceStats?.isFile() || !sourceFile.toLowerCase().endsWith('.dump.gz')) {
    throw new Error('Seleziona un file backup .dump.gz valido.');
  }
  const url = new URL(databaseUrl);
  if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
    throw new Error('L’import è consentito esclusivamente verso PostgreSQL su localhost.');
  }
  const databaseName = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!databaseName) throw new Error('DATABASE_URL non contiene il nome del database locale.');
  const adminDatabase = databaseName === 'postgres' ? 'template1' : 'postgres';
  const adminPool = new Pool({ connectionString: connectionUrl(url, adminDatabase), max: 2 });
  const id = randomUUID().replaceAll('-', '');
  const stageName = `gestionale_local_import_${id}`.slice(0, 63);
  const previousName = `gestionale_local_previous_${id}`.slice(0, 63);
  const workDirectory = path.resolve('.local', 'production-imports', id);
  const sourceDump = path.join(workDirectory, 'production.dump');
  const localBackupDump = path.join(workDirectory, 'local-before-import.dump');
  const localBackupGzip = path.join(process.cwd(), 'backups', 'local-import', `${databaseName}-${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}.dump.gz`);
  const environment = postgresEnvironment(url);
  let currentRenamed = false;
  let stageActivated = false;
  try {
    await mkdir(workDirectory, { recursive: true, mode: 0o700 });
    await mkdir(path.dirname(localBackupGzip), { recursive: true, mode: 0o700 });
    await pipeline(createReadStream(sourceFile), createGunzip(), createWriteStream(sourceDump, { flags: 'wx' }));
    await run(process.env.PG_DUMP_BIN || 'pg_dump', [
      '--format=custom',
      '--no-owner',
      '--no-privileges',
      `--file=${localBackupDump}`,
    ], environment);
    await pipeline(createReadStream(localBackupDump), createGzip({ level: 9 }), createWriteStream(localBackupGzip, { flags: 'wx' }));
    const beforeChecksum = await sha256(localBackupGzip);
    await adminPool.query(`create database ${quoteIdentifier(stageName)}`);
    await run(process.env.PG_RESTORE_BIN || 'pg_restore', [
      '--no-owner',
      '--no-privileges',
      '--exit-on-error',
      `--dbname=${stageName}`,
      sourceDump,
    ], { ...environment, PGDATABASE: stageName });
    const stagePool = new Pool({ connectionString: connectionUrl(url, stageName), max: 2 });
    const stageCounts = await validateLocalDatabase(stagePool);
    await stagePool.end();
    const client = await adminPool.connect();
    try {
      const { rows: [lock] } = await client.query('select pg_try_advisory_lock(817246391031::bigint) acquired');
      if (!lock?.acquired) throw new Error('È già in corso un import locale.');
      const { rows: activeConnections } = await client.query(
        'select pid,datname from pg_stat_activity where datname=$1 and pid<>pg_backend_pid()',
        [databaseName],
      );
      if (activeConnections.length) {
        throw new Error(
          `Import annullato: ${activeConnections.length} connessioni attive sul database configurato ${databaseName}; nessuna connessione è stata terminata.`,
        );
      }
      await client.query(`alter database ${quoteIdentifier(databaseName)} rename to ${quoteIdentifier(previousName)}`);
      currentRenamed = true;
      await client.query(`alter database ${quoteIdentifier(stageName)} rename to ${quoteIdentifier(databaseName)}`);
      stageActivated = true;
    } catch (error) {
      if (currentRenamed && !stageActivated) {
        await adminPool.query(`alter database ${quoteIdentifier(previousName)} rename to ${quoteIdentifier(databaseName)}`);
      }
      throw error;
    } finally {
      await client.query('select pg_advisory_unlock(817246391031::bigint)').catch(() => {});
      client.release();
    }
    const activePool = new Pool({ connectionString: connectionUrl(url, databaseName), max: 2 });
    const activeCounts = await validateLocalDatabase(activePool);
    await activePool.end();
    console.log(JSON.stringify({
      status: 'completed',
      sourceFile,
      localBackup: localBackupGzip,
      localBackupChecksumSha256: beforeChecksum,
      previousDatabase: previousName,
      stageCounts,
      activeCounts,
      message: 'DATABASE LOCALE AGGIORNATO',
    }, null, 2));
  } catch (error) {
    if (currentRenamed && stageActivated) {
      const { rows: activeConnections } = await adminPool.query(
        'select pid,datname from pg_stat_activity where datname=$1 and pid<>pg_backend_pid()',
        [databaseName],
      ).catch(() => ({ rows: [] }));
      if (activeConnections.length) throw new Error('Recovery import annullato: il database principale ha connessioni attive.');
      await adminPool.query(`alter database ${quoteIdentifier(databaseName)} rename to ${quoteIdentifier(`failed_${id}`.slice(0, 63))}`).catch(() => {});
      await adminPool.query(`alter database ${quoteIdentifier(previousName)} rename to ${quoteIdentifier(databaseName)}`).catch(() => {});
      console.error('Import locale fallito: database locale precedente ripristinato.');
    } else if (!stageActivated) {
      await adminPool.query(`drop database if exists ${quoteIdentifier(stageName)}`).catch(() => {});
    }
    throw error;
  } finally {
    await adminPool.end();
    await rm(workDirectory, { recursive: true, force: true });
  }
};

main().catch((error) => {
  console.error(JSON.stringify({ status: 'failed', message: error.message }, null, 2));
  process.exitCode = 1;
});
