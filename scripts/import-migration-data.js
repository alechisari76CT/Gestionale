import pg from 'pg';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { Client } = pg;
const allowedKeys = [
  'partyhouse-clients',
  'partyhouse-event-bookings',
  'partyhouse-listino',
  'partyhouse-packages',
  'warehouse-products',
  'warehouse-movements',
  'external-services',
  'external-service-suppliers',
];

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL mancante. Imposta la connessione PostgreSQL del server.');
}

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const inputPath = process.env.MIGRATION_FILE
  ? path.resolve(process.env.MIGRATION_FILE)
  : path.join(projectRoot, 'migration-data.json');
const input = JSON.parse(await readFile(inputPath, 'utf8'));
const rows = Array.isArray(input?.records) ? input.records : [];

const records = allowedKeys.map((key) => {
  const record = rows.find((entry) => entry?.key === key);
  if (!record) throw new Error(`Chiave obbligatoria assente nel file: ${key}`);
  if (!Array.isArray(record.value)) throw new Error(`Il valore di ${key} deve essere un array JSON.`);
  return record;
});

const client = new Client({ connectionString: databaseUrl });
await client.connect();

try {
  await client.query('begin');
  for (const record of records) {
    await client.query(
      `insert into workspace_data (workspace_id,key,value,updated_by,updated_at)
       values ('principale',$1,$2,$3,$4)
       on conflict (workspace_id,key) do update set
         value=excluded.value,
         updated_by=excluded.updated_by,
         updated_at=excluded.updated_at`,
      [
        record.key,
        JSON.stringify(record.value),
        null,
        record.updatedAt || new Date().toISOString(),
      ],
    );
  }
  await client.query('commit');
  console.log(`Importate ${records.length} chiavi in workspace_data da ${inputPath}`);
} catch (error) {
  await client.query('rollback');
  throw error;
} finally {
  await client.end();
}
