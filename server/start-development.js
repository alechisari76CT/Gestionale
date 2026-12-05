import EmbeddedPostgres from 'embedded-postgres';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { existsSync } from 'node:fs';

const databaseDir = path.resolve('.local/postgres');
const database = new EmbeddedPostgres({
  databaseDir,
  user: 'gestionale',
  password: 'gestionale',
  port: 55432,
  persistent: true,
  autoRehydrateSymlinks: true,
});

if (!existsSync(path.join(databaseDir, 'PG_VERSION'))) await database.initialise();
await database.start();

const client = database.getPgClient();
await client.connect();
await client.query('select 1').catch((error) => {
  console.error('PostgreSQL locale non raggiungibile', error);
  process.exit(1);
});
await client.end();

const api = spawn(process.execPath, ['server/server.js'], {
  cwd: process.cwd(),
  stdio: 'inherit',
  env: process.env,
});

const stop = async () => {
  api.kill('SIGTERM');
  await database.stop();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
