import pg from 'pg';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { Client } = pg;
const keys = [
  'partyhouse-clients',
  'partyhouse-event-bookings',
  'partyhouse-listino',
  'partyhouse-packages',
  'warehouse-products',
  'warehouse-movements',
  'external-services',
  'external-service-suppliers',
];

const client = new Client({
  host: '127.0.0.1',
  port: 55432,
  user: 'gestionale',
  password: process.env.PGPASSWORD || 'gestionale',
  database: 'postgres',
});

await client.connect();

try {
  const { rows } = await client.query(
    `select key, value, updated_by, updated_at
     from workspace_data
     where key = any($1::text[])
     order by key`,
    [keys],
  );

  const exportRows = rows.map((row) => ({
    key: row.key,
    value: JSON.parse(row.value),
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  }));

  const rowsByKey = new Map(exportRows.map((row) => [row.key, row]));
  const output = {
    database: 'postgres',
    exportedAt: new Date().toISOString(),
    keys,
    records: keys.map((key) => rowsByKey.get(key) || null),
  };

  const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const destination = path.join(projectRoot, 'migration-data.json');
  await writeFile(destination, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

  const exportedKeys = exportRows.map((row) => row.key);
  const missingKeys = keys.filter((key) => !exportedKeys.includes(key));
  console.log(`Esportati ${exportRows.length} record in ${destination}`);
  if (missingKeys.length) console.log(`Chiavi non presenti: ${missingKeys.join(', ')}`);
} finally {
  await client.end();
}
