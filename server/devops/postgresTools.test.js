import assert from 'node:assert/strict';
import test from 'node:test';
import {
  commandArguments,
  postgresMajorVersion,
  resolvePostgresCommand,
} from './postgresTools.js';

test('PostgreSQL major versions are parsed from server and client output', () => {
  assert.equal(postgresMajorVersion('17.12'), 17);
  assert.equal(postgresMajorVersion('pg_dump (PostgreSQL) 17.12'), 17);
  assert.equal(postgresMajorVersion('PostgreSQL 19.0.1'), 19);
});

test('host pg_dump is selected when its major matches the database server', async () => {
  const command = await resolvePostgresCommand({
    tool: 'pg_dump',
    serverVersion: '17.12',
    toolPath: '/usr/bin/pg_dump',
    databaseUrl: 'postgresql://gestionale:gestionale@127.0.0.1:5432/gestionale',
    hostVersion: 'pg_dump (PostgreSQL) 17.12',
    containers: [],
  });
  assert.deepEqual(command, {
    mode: 'host',
    command: '/usr/bin/pg_dump',
    prefixArgs: [],
    expectedMajor: 17,
  });
});

test('Docker pg_dump is selected for a mismatched host client', async () => {
  const command = await resolvePostgresCommand({
    tool: 'pg_dump',
    serverVersion: '17.12',
    toolPath: '/usr/bin/pg_dump',
    databaseUrl: 'postgresql://gestionale:gestionale@127.0.0.1:5432/gestionale',
    hostVersion: 'pg_dump (PostgreSQL) 16.16',
    containers: [{ name: 'gestionale-postgres-1', image: 'postgres:17' }],
    containerPortMatches: async () => true,
    dockerExec: async () => 'pg_dump (PostgreSQL) 17.12',
  });
  assert.equal(command.mode, 'docker');
  assert.equal(command.container, 'gestionale-postgres-1');
  assert.deepEqual(
    commandArguments(command, 'pg_dump', ['--format=custom']),
    [
      'exec', '-i',
      '-e', 'PGPASSWORD',
      '-e', 'PGUSER',
      '-e', 'PGDATABASE',
      'gestionale-postgres-1',
      'pg_dump',
      '--format=custom',
    ],
  );
});

test('Docker pg_restore is selected for the same version when the host client is older', async () => {
  const command = await resolvePostgresCommand({
    tool: 'pg_restore',
    serverVersion: '17.12',
    toolPath: '/usr/bin/pg_restore',
    databaseUrl: 'postgresql://gestionale:gestionale@127.0.0.1:5432/gestionale',
    hostVersion: 'pg_restore (PostgreSQL) 16.16',
    containers: [{ name: 'gestionale-postgres-1', image: 'postgres:17' }],
    containerPortMatches: async () => true,
    dockerExec: async () => 'pg_restore (PostgreSQL) 17.12',
  });
  assert.equal(command.mode, 'docker');
  assert.equal(command.container, 'gestionale-postgres-1');
  assert.deepEqual(
    commandArguments(command, 'pg_restore', ['--list', '/tmp/validation.dump']),
    [
      'exec', '-i',
      '-e', 'PGPASSWORD',
      '-e', 'PGUSER',
      '-e', 'PGDATABASE',
      'gestionale-postgres-1',
      'pg_restore',
      '--list',
      '/tmp/validation.dump',
    ],
  );
});

test('Docker pg_restore archive argument is a real file path, never stdin', () => {
  const command = {
    mode: 'docker',
    command: 'docker',
    prefixArgs: ['exec', '-i', 'gestionale-postgres-1'],
    expectedMajor: 17,
  };
  const args = commandArguments(command, 'pg_restore', [
    '--list',
    '/tmp/gestionale-restore-validation.dump',
  ]);
  assert.equal(args.includes('-'), false);
  assert.equal(args.at(-1), '/tmp/gestionale-restore-validation.dump');
});

test('mismatched host and Docker clients fail explicitly', async () => {
  await assert.rejects(
    resolvePostgresCommand({
      tool: 'pg_dump',
      serverVersion: '17.12',
      toolPath: '/usr/bin/pg_dump',
      databaseUrl: 'postgresql://gestionale:gestionale@127.0.0.1:5432/gestionale',
      hostVersion: 'pg_dump (PostgreSQL) 16.16',
      containers: [{ name: 'gestionale-postgres-1', image: 'postgres:16' }],
      containerPortMatches: async () => true,
      dockerExec: async () => 'pg_dump (PostgreSQL) 16.16',
    }),
    /Nessun pg_dump della stessa versione/,
  );
});

