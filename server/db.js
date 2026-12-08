import pg from 'pg';
import { config } from './config.js';

const { Pool } = pg;
const configuredDatabaseName = () =>
  decodeURIComponent(new URL(config.databaseUrl).pathname.replace(/^\//, ''));
const applicationDatabaseName = () =>
  ['postgres', 'template0', 'template1'].includes(configuredDatabaseName())
    ? process.env.DEVOPS_APPLICATION_DATABASE || 'gestionale'
    : configuredDatabaseName();
export const applicationDatabaseUrl = () => {
  const url = new URL(config.databaseUrl);
  url.pathname = `/${applicationDatabaseName()}`;
  return url.toString();
};
export let pool = new Pool({ connectionString: applicationDatabaseUrl() });
const attachPoolErrorHandler = (activePool) => {
  activePool.on('error', (error) => {
    console.error('Connessione PostgreSQL inattesa terminata.', {
      code: error.code,
      message: error.message,
      database: error.database || null,
      processId: error.processId || error.pid || null,
    });
  });
};
attachPoolErrorHandler(pool);

export const closeApplicationPool = async () => {
  const active = pool;
  await active.end();
};

export const reopenApplicationPool = () => {
  pool = new Pool({ connectionString: applicationDatabaseUrl() });
  attachPoolErrorHandler(pool);
  return pool;
};

const safeDatabaseIdentifier = (name) => {
  if (!/^[a-z0-9_]+$/i.test(name)) throw new Error(`Nome database non autorizzato: ${name}`);
  return `"${name}"`;
};

export const selectRecoveryDatabaseCandidate = (validCandidates) => {
  const unique = [...new Set(validCandidates || [])];
  if (unique.length !== 1) {
    throw new Error(
      `Database principale assente; trovate ${unique.length} recovery valide, recupero automatico impossibile.`,
    );
  }
  return unique[0];
};

export async function recoverMissingApplicationDatabase() {
  const url = new URL(applicationDatabaseUrl());
  const productionName = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!productionName) throw new Error('DATABASE_URL non contiene il database applicativo.');
  const controlUrl = new URL(url);
  controlUrl.pathname = `/${productionName === 'postgres' ? 'template1' : 'postgres'}`;
  const control = new Pool({ connectionString: controlUrl.toString(), max: 2 });
  try {
    const { rows: production } = await control.query(
      'select 1 from pg_database where datname=$1',
      [productionName],
    );
    if (production.length) return { recovered: false, productionName };

    const recoveryPrefix = String(config.restoreRecoveryPrefix).replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
    const { rows: candidates } = await control.query(
      `select datname
       from pg_database
       where datname like ($1 || '%')
       order by oid`,
      [recoveryPrefix],
    );
    const valid = [];
    for (const candidate of candidates) {
      const candidateUrl = new URL(url);
      candidateUrl.pathname = `/${candidate.datname}`;
      const candidatePool = new Pool({ connectionString: candidateUrl.toString(), max: 1 });
      try {
        const { rows: [schema] } = await candidatePool.query(
          `select
             to_regclass('public.users') is not null
             and to_regclass('public.workspace_data') is not null
             and to_regclass('public.devops_backups') is not null as valid`,
        );
        if (schema?.valid) valid.push(candidate.datname);
      } catch {
        // Candidate is not an application recovery database.
      } finally {
        await candidatePool.end().catch(() => {});
      }
    }
    const candidate = selectRecoveryDatabaseCandidate(valid);
    const client = await control.connect();
    try {
      await client.query('select pg_advisory_lock(817246391030::bigint)');
      const { rows: [stillMissing] } = await client.query(
        'select not exists(select 1 from pg_database where datname=$1) as missing',
        [productionName],
      );
      if (stillMissing?.missing) {
        await client.query(
          `alter database ${safeDatabaseIdentifier(candidate)}
           rename to ${safeDatabaseIdentifier(productionName)}`,
        );
      }
    } finally {
      await client.query('select pg_advisory_unlock(817246391030::bigint)').catch(() => {});
      client.release();
    }
    return { recovered: true, productionName, source: candidate };
  } finally {
    await control.end();
  }
}

export async function initializeDatabase() {
  await pool.query('create extension if not exists pgcrypto');
  await pool.query(`
    create table if not exists users (
      id uuid primary key default gen_random_uuid(),
      username varchar(32) unique not null,
      display_name text not null,
      password_hash text not null,
      role varchar(10) not null default 'user' check (role in ('admin', 'user')),
      active boolean not null default true,
      permissions jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create table if not exists workspace_data (
      workspace_id text not null,
      key text not null,
      value text not null,
      updated_by uuid references users(id),
      updated_at timestamptz not null default now(),
      primary key (workspace_id, key)
    );
    alter table users add column if not exists email text;
    alter table users add column if not exists whatsapp text;
    alter table users add column if not exists is_test boolean not null default false;
    alter table users add column if not exists must_change_password boolean not null default false;
    create table if not exists b2b_delivery_settings (
      id smallint primary key default 1 check (id = 1),
      allowed_postal_codes text[] not null default '{}'::text[],
      unsupported_postal_message text not null default 'Per questa zona non è prevista consegna.',
      no_fixed_hours_message text not null default 'Senza orari di apertura non è prevista consegna.',
      home_delivery_rules text not null default '',
      updated_by uuid references users(id) on delete set null,
      updated_at timestamptz not null default now()
    );
    insert into b2b_delivery_settings(id) values (1) on conflict do nothing;
    create table if not exists b2b_clients (
      id uuid primary key default gen_random_uuid(),
      business_name varchar(300) not null,
      contact_surname varchar(160) not null,
      contact_first_name varchar(160) not null,
      tax_id varchar(40) not null,
      address varchar(300) not null,
      locality varchar(180) not null,
      postal_code varchar(10) not null,
      whatsapp varchar(80),
      email varchar(240),
      electronic_invoice boolean not null default false,
      unique_code varchar(20),
      business_type varchar(24) not null check (business_type in ('shop','event_venue','wedding_planner','other')),
      has_fixed_hours boolean,
      opening_hours jsonb not null default '[]'::jsonb,
      delivery_message text,
      delivery_eligible boolean not null default false,
      active boolean not null default true,
      created_by uuid references users(id) on delete set null,
      updated_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create index if not exists b2b_clients_name_idx on b2b_clients(business_name);
    create index if not exists b2b_clients_postal_idx on b2b_clients(postal_code);
    create table if not exists b2b_client_credentials (
      id uuid primary key default gen_random_uuid(),
      client_id uuid not null unique references b2b_clients(id) on delete cascade,
      username varchar(80) not null unique,
      password_hash text not null,
      active boolean not null default true,
      must_change_password boolean not null default true,
      last_login_at timestamptz,
      created_by uuid references users(id) on delete set null,
      updated_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create table if not exists devops_backups (
      id uuid primary key default gen_random_uuid(),
      file_name text not null unique,
      storage_path text not null unique,
      environment varchar(40) not null,
      database_name text not null,
      backup_type varchar(24) not null default 'manual'
        check (backup_type in ('manual','scheduled','pre_deploy','pre_restore','pre_rollback')),
      format varchar(24) not null default 'pg-custom'
        check (format in ('pg-custom')),
      compression varchar(24) not null default 'gzip'
        check (compression in ('gzip')),
      size_bytes bigint,
      checksum_sha256 varchar(64),
      integrity_status varchar(24) not null default 'checking'
        check (integrity_status in ('checking','valid','invalid','missing','error')),
      integrity_checked_at timestamptz,
      is_protected boolean not null default false,
      restore_test_status varchar(24) not null default 'not_tested'
        check (restore_test_status in ('not_tested','running','passed','failed','expired')),
      restore_tested_at timestamptz,
      restore_confidence varchar(24)
        check (restore_confidence in ('pass','pass_with_warning','failed')),
      status varchar(24) not null default 'running'
        check (status in ('running','completed','failed')),
      error_message text,
      created_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      completed_at timestamptz
    );
    alter table devops_backups add column if not exists backup_type varchar(24) not null default 'manual';
    alter table devops_backups add column if not exists is_protected boolean not null default false;
    alter table devops_backups add column if not exists restore_test_status varchar(24) not null default 'not_tested';
    alter table devops_backups add column if not exists restore_tested_at timestamptz;
    alter table devops_backups add column if not exists restore_confidence varchar(24);
    create index if not exists devops_backups_created_idx on devops_backups(created_at desc);
    create table if not exists devops_backup_schedules (
      id smallint primary key default 1 check (id = 1),
      environment varchar(40) not null,
      enabled boolean not null default true,
      timezone varchar(80) not null default 'Europe/Rome',
      schedule_time varchar(5) not null default '02:00',
      daily_retention integer not null default 7 check (daily_retention >= 0),
      weekly_retention integer not null default 4 check (weekly_retention >= 0),
      monthly_retention integer not null default 6 check (monthly_retention >= 0),
      next_run_at timestamptz,
      last_attempt_at timestamptz,
      last_success_at timestamptz,
      last_status varchar(24) check (last_status in ('running','success','error','skipped')),
      last_error text,
      last_run_backup_id uuid references devops_backups(id) on delete set null,
      last_attempt_date date,
      updated_at timestamptz not null default now()
    );
    create table if not exists devops_operation_logs (
      id uuid primary key default gen_random_uuid(),
      operation varchar(48) not null,
      backup_id uuid references devops_backups(id) on delete set null,
      user_id uuid references users(id) on delete set null,
      status varchar(24) not null check (status in ('started','success','error')),
      message text not null,
      risk_level varchar(16) check (risk_level in ('safe','caution','dangerous','critical')),
      risk_description text,
      metadata jsonb not null default '{}'::jsonb,
      correlation_id uuid not null,
      started_at timestamptz not null default now(),
      completed_at timestamptz
    );
    create index if not exists devops_operation_logs_created_idx
      on devops_operation_logs(started_at desc);
    create table if not exists devops_maintenance (
      id uuid primary key default gen_random_uuid(),
      environment varchar(40) not null,
      active boolean not null default true,
      reason text not null,
      operation_type varchar(80),
      operation_id uuid,
      activated_by uuid not null references users(id),
      activated_at timestamptz not null default now(),
      expires_at timestamptz,
      deactivated_by uuid references users(id),
      deactivated_at timestamptz,
      correlation_id uuid not null default gen_random_uuid(),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      check (not active or deactivated_at is null),
      check (active or deactivated_at is not null)
    );
    create unique index if not exists devops_maintenance_single_active_idx
      on devops_maintenance(environment) where active;
    create index if not exists devops_maintenance_environment_history_idx
      on devops_maintenance(environment,activated_at desc);
    create table if not exists devops_restore_tests (
      id uuid primary key default gen_random_uuid(),
      backup_id uuid not null references devops_backups(id) on delete cascade,
      environment varchar(40) not null,
      temporary_database_name varchar(80) not null unique,
      status varchar(24) not null default 'pending'
        check (status in ('pending','running','passed','failed')),
      risk_level varchar(16) not null default 'safe'
        check (risk_level in ('safe','caution','dangerous','critical')),
      checks jsonb not null default '[]'::jsonb,
      tables_count integer,
      database_size_bytes bigint,
      confidence varchar(24)
        check (confidence in ('pass','pass_with_warning','failed')),
      message text,
      started_by uuid references users(id) on delete set null,
      started_at timestamptz,
      completed_at timestamptz,
      cleanup_started_at timestamptz,
      cleanup_completed_at timestamptz,
      cleanup_completed boolean not null default false,
      duration_ms bigint,
      correlation_id uuid not null default gen_random_uuid(),
      created_at timestamptz not null default now()
    );
    create index if not exists devops_restore_tests_backup_created_idx
      on devops_restore_tests(backup_id,created_at desc);
    create table if not exists devops_backup_downloads (
      id uuid primary key default gen_random_uuid(),
      backup_id uuid not null references devops_backups(id) on delete cascade,
      user_id uuid not null references users(id) on delete cascade,
      environment varchar(40) not null,
      reason varchar(40) not null check (reason in ('local_migration','technical_verification','external_backup','technical_support','other')),
      token_hash char(64) not null unique,
      expires_at timestamptz not null,
      requested_at timestamptz not null default now(),
      used_at timestamptz,
      completed_at timestamptz,
      failed_at timestamptz,
      status varchar(24) not null default 'requested'
        check (status in ('requested','used','completed','failed','expired')),
      size_bytes bigint not null,
      checksum_sha256 varchar(64) not null,
      ip_address inet,
      user_agent_hash char(64),
      correlation_id uuid not null default gen_random_uuid(),
      check (expires_at > requested_at)
    );
    create index if not exists devops_backup_downloads_expiry_idx
      on devops_backup_downloads(status,expires_at);
    create index if not exists devops_backup_downloads_user_backup_idx
      on devops_backup_downloads(user_id,backup_id,requested_at desc);
    create table if not exists devops_releases (
      id uuid primary key default gen_random_uuid(),
      environment varchar(40) not null,
      version varchar(80),
      commit_sha varchar(40) not null,
      short_commit varchar(12) not null,
      branch varchar(160),
      tag varchar(160),
      author_name varchar(240) not null,
      commit_message text not null,
      committed_at timestamptz not null,
      build_date timestamptz,
      artifact_fingerprint varchar(64),
      source varchar(24) not null default 'git',
      is_current boolean not null default false,
      working_tree_clean boolean,
      notes text,
      discovered_by uuid references users(id) on delete set null,
      discovered_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique(environment,commit_sha)
    );
    create unique index if not exists devops_releases_current_environment_idx
      on devops_releases(environment) where is_current;
    create index if not exists devops_releases_environment_date_idx
      on devops_releases(environment,committed_at desc);
    alter table devops_releases drop constraint if exists devops_releases_source_check;
    alter table devops_releases
      add constraint devops_releases_source_check
      check (source in ('git','deployment','local_upload'));
    create table if not exists devops_upload_tickets (
      id uuid primary key default gen_random_uuid(),
      token_hash char(64) not null unique,
      publisher_id text,
      publisher_name text,
      manifest jsonb not null,
      expected_checksum char(64) not null,
      expected_size_bytes bigint not null,
      environment varchar(40) not null,
      expires_at timestamptz not null,
      used_at timestamptz,
      created_at timestamptz not null default now()
    );
    create index if not exists devops_upload_tickets_expiry_idx
      on devops_upload_tickets(expires_at);
    alter table users drop constraint if exists users_role_check;
    alter table users alter column role type varchar(20);
    alter table users add constraint users_role_check check (role in ('admin','user','super_admin'));
    create table if not exists devops_jobs (
      id uuid primary key default gen_random_uuid(),
      type varchar(40) not null,
      environment varchar(40) not null,
      release_id uuid references devops_releases(id),
      previous_release_id uuid references devops_releases(id),
      status varchar(24) not null
        check (status in ('queued','running','succeeded','failed','rolling_back','rolled_back','cancelled')),
      risk_level varchar(16) not null default 'caution'
        check (risk_level in ('safe','caution','dangerous','critical')),
      progress_percent integer not null default 0 check (progress_percent between 0 and 100),
      current_step varchar(80),
      user_id uuid references users(id) on delete set null,
      maintenance_id uuid references devops_maintenance(id) on delete set null,
      correlation_id uuid not null unique default gen_random_uuid(),
      preview jsonb not null default '{}'::jsonb,
      result jsonb not null default '{}'::jsonb,
      error_code varchar(80),
      error_message text,
      started_at timestamptz,
      completed_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create unique index if not exists devops_jobs_active_deploy_environment_idx
      on devops_jobs(environment,type)
      where status in ('running','rolling_back');
    create unique index if not exists devops_jobs_active_software_environment_idx
      on devops_jobs(environment)
      where status in ('running','rolling_back');
    create index if not exists devops_jobs_created_environment_idx
      on devops_jobs(environment,created_at desc);
    create table if not exists devops_job_events (
      id bigserial primary key,
      job_id uuid not null references devops_jobs(id) on delete cascade,
      step varchar(80) not null,
      level varchar(16) not null check (level in ('info','success','warning','error')),
      message text not null,
      progress_percent integer not null check (progress_percent between 0 and 100),
      created_at timestamptz not null default now()
    );
    create index if not exists devops_job_events_job_created_idx
      on devops_job_events(job_id,created_at,id);
    create table if not exists devops_operation_challenges (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references users(id) on delete cascade,
      operation varchar(40) not null,
      target_type varchar(40) not null default 'release',
      target_id uuid not null,
      challenge_hash char(64) not null unique,
      expires_at timestamptz not null,
      used_at timestamptz,
      created_at timestamptz not null default now(),
      correlation_id uuid not null default gen_random_uuid()
    );
    alter table devops_operation_challenges drop constraint if exists devops_operation_challenges_target_id_fkey;
    alter table devops_operation_challenges drop constraint if exists devops_operation_challenges_operation_check;
    alter table devops_operation_challenges
      add constraint devops_operation_challenges_operation_check
      check (operation in ('rollback_software','restore_database'));
    create index if not exists devops_operation_challenges_expiry_idx
      on devops_operation_challenges(operation,expires_at);
    do $$
    begin
      if not exists (select 1 from pg_constraint where conname='devops_jobs_type_check') then
        alter table devops_jobs
          add constraint devops_jobs_type_check
          check (type in (
            'deploy_software','rollback_software','restore_database','application_update',
            'sync_application_pc_to_server','sync_application_server_to_pc',
            'sync_archives_pc_to_server','sync_archives_server_to_pc'
          ));
      end if;
      if exists (
        select 1 from pg_constraint
        where conname='devops_jobs_type_check'
          and pg_get_constraintdef(oid) not like '%sync_archives_server_to_pc%'
      ) then
        alter table devops_jobs drop constraint devops_jobs_type_check;
        alter table devops_jobs
          add constraint devops_jobs_type_check
          check (type in (
            'deploy_software','rollback_software','restore_database','application_update',
            'sync_application_pc_to_server','sync_application_server_to_pc',
            'sync_archives_pc_to_server','sync_archives_server_to_pc'
          ));
      end if;
    end $$;
    alter table devops_backups add column if not exists last_restore_test_id uuid;
    do $$
    begin
      if not exists (
        select 1 from pg_constraint where conname='devops_backups_last_restore_test_fk'
      ) then
        alter table devops_backups
          add constraint devops_backups_last_restore_test_fk
          foreign key (last_restore_test_id)
          references devops_restore_tests(id) on delete set null;
      end if;
    end $$;
    alter table devops_operation_logs
      add column if not exists risk_level varchar(16)
        check (risk_level in ('safe','caution','dangerous','critical'));
    alter table devops_operation_logs add column if not exists risk_description text;
    create table if not exists satellite_cash (
      id uuid primary key default gen_random_uuid(),
      operator_id uuid not null references users(id),
      created_by uuid not null references users(id),
      opening_balance numeric(12,2) not null default 0,
      status varchar(20) not null default 'open' check (status in ('open','pending_approval','approved')),
      selected_admin_id uuid references users(id),
      closed_at timestamptz,
      approved_at timestamptz,
      created_at timestamptz not null default now()
    );
    create table if not exists satellite_cash_movements (
      id uuid primary key default gen_random_uuid(),
      satellite_cash_id uuid not null references satellite_cash(id) on delete cascade,
      created_by uuid not null references users(id),
      date date not null,
      direction varchar(10) not null check (direction in ('income','expense')),
      amount numeric(12,2) not null check (amount > 0),
      register varchar(12) not null check (register in ('cash','bank','other')),
      area varchar(20) not null check (area in ('partyhouse','laboratorio','mascotte')),
      description text not null,
      supplier text,
      supplier_id text,
      attachment jsonb,
      allocations jsonb not null default '{}'::jsonb,
      updated_at timestamptz not null default now(),
      created_at timestamptz not null default now()
    );
    alter table satellite_cash_movements add column if not exists updated_at timestamptz not null default now();
    alter table satellite_cash_movements add column if not exists supplier text;
    alter table satellite_cash_movements add column if not exists supplier_id text;
    alter table satellite_cash_movements add column if not exists attachment jsonb;
    alter table satellite_cash_movements add column if not exists allocations jsonb not null default '{}'::jsonb;
    create table if not exists catalog_components (
      id uuid primary key default gen_random_uuid(),
      code varchar(80) not null unique,
      component_type varchar(24) not null check (component_type in ('material','base_product','process','accessory','extra')),
      name varchar(240) not null,
      category varchar(160) not null,
      usage_mode varchar(48) not null check (usage_mode in ('production_consumable','purchased_customizable','configuration_accessory','service_operation','commercial_extra')),
      unit varchar(24) not null,
      description text,
      active boolean not null default true,
      track_stock boolean not null default false,
      portioned boolean not null default false,
      stock_step numeric(18,6) not null default 1 check (stock_step > 0),
      minimum_stock numeric(18,6),
      warning_stock numeric(18,6),
      internal_cost numeric(18,6),
      package_cost numeric(18,6),
      package_content numeric(18,6),
      images jsonb not null default '[]'::jsonb,
      notes text,
      supported_material_ids jsonb not null default '[]'::jsonb,
      created_by uuid references users(id) on delete set null,
      updated_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      check (minimum_stock is null or minimum_stock >= 0),
      check (warning_stock is null or warning_stock >= 0),
      check (internal_cost is null or internal_cost >= 0),
      check (package_cost is null or package_cost >= 0),
      check (package_content is null or package_content > 0)
    );
    create index if not exists catalog_components_type_active_idx
      on catalog_components(component_type, active);
    create index if not exists catalog_components_category_idx
      on catalog_components(category);
    create table if not exists laboratory_machine_categories (
      id uuid primary key default gen_random_uuid(),
      name varchar(120) not null unique,
      active boolean not null default true,
      created_at timestamptz not null default now()
    );
    insert into laboratory_machine_categories(name)
      values ('Laser'), ('Stampante UV'), ('Plotter'), ('Stampante Sublimatica'),
             ('Pressa'), ('Ricamatrice'), ('Fresa'), ('Cutter'), ('Assemblaggio'), ('Altro')
      on conflict (name) do nothing;
    create table if not exists laboratory_machines (
      id uuid primary key default gen_random_uuid(),
      code varchar(80) not null unique,
      name varchar(240) not null,
      category_id uuid not null references laboratory_machine_categories(id),
      brand varchar(160),
      model varchar(160),
      serial_number varchar(160),
      purchase_date date,
      status varchar(24) not null default 'available'
        check (status in ('available','maintenance','out_of_service','decommissioned','reserved','test')),
      notes text,
      active boolean not null default true,
      created_by uuid references users(id) on delete set null,
      updated_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create index if not exists laboratory_machines_category_status_idx
      on laboratory_machines(category_id,status,active);
    alter table laboratory_machines
      add column if not exists supported_material_ids jsonb not null default '[]'::jsonb;
    create table if not exists laboratory_process_machines (
      id uuid primary key default gen_random_uuid(),
      process_id uuid not null references catalog_components(id) on delete cascade,
      machine_id uuid not null references laboratory_machines(id) on delete cascade,
      priority integer not null default 0,
      preferred boolean not null default false,
      active boolean not null default true,
      created_at timestamptz not null default now(),
      unique(process_id,machine_id)
    );
    create index if not exists laboratory_process_machines_process_idx
      on laboratory_process_machines(process_id,active,priority,preferred);
    create table if not exists laboratory_machine_maintenances (
      id uuid primary key default gen_random_uuid(),
      machine_id uuid not null references laboratory_machines(id) on delete cascade,
      maintenance_type varchar(24) not null check (maintenance_type in ('scheduled','extraordinary')),
      title varchar(240) not null,
      notes text,
      planned_start timestamptz,
      planned_end timestamptz,
      started_at timestamptz,
      completed_at timestamptz,
      status varchar(24) not null default 'planned'
        check (status in ('planned','in_progress','completed','cancelled')),
      created_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      check (planned_end is null or planned_start is null or planned_end > planned_start)
    );
    create index if not exists laboratory_machine_maintenances_machine_idx
      on laboratory_machine_maintenances(machine_id,status,planned_start);
    create table if not exists configurable_product_families_preview (
      id uuid primary key default gen_random_uuid(),
      name varchar(240) not null,
      description text,
      active boolean not null default true,
      definition jsonb not null,
      created_by uuid references users(id) on delete set null,
      updated_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create table if not exists configurable_product_families (
      id uuid primary key default gen_random_uuid(),
      code varchar(100) unique,
      name varchar(240) not null,
      description text,
      active boolean not null default true,
      category varchar(160),
      images jsonb not null default '[]'::jsonb,
      version integer not null default 1,
      archived_at timestamptz,
      created_by uuid references users(id) on delete set null,
      updated_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create table if not exists product_categories (
      id uuid primary key default gen_random_uuid(),
      parent_id uuid references product_categories(id) on delete set null,
      name varchar(160) not null,
      slug varchar(180) not null,
      active boolean not null default true,
      sort_order integer not null default 0,
      image jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique(parent_id,slug)
    );
    create unique index if not exists product_categories_root_slug_idx
      on product_categories(slug) where parent_id is null;
    create index if not exists product_categories_parent_order_idx
      on product_categories(parent_id,sort_order,name);
    alter table configurable_product_families
      add column if not exists product_type varchar(20) not null default 'CONFIGURABLE'
        check (product_type in ('STANDARD','CONFIGURABLE'));
    alter table configurable_product_families
      add column if not exists category_id uuid references product_categories(id) on delete set null;
    alter table configurable_product_families
      add column if not exists configuration_parameters jsonb not null default '[]'::jsonb;
    alter table configurable_product_families
      add column if not exists configuration_defaults jsonb not null default '{}'::jsonb;
    alter table configurable_product_families
      add column if not exists feasibility_rules jsonb not null default '{}'::jsonb;
    create table if not exists configurable_product_family_options (
      id uuid primary key default gen_random_uuid(),
      family_id uuid not null references configurable_product_families(id) on delete cascade,
      option_type varchar(24) not null check (option_type in ('shape','material','finish','technique')),
      label varchar(160) not null,
      component_id uuid references catalog_components(id) on delete set null,
      availability_status varchar(24) not null default 'available'
        check (availability_status in ('available','limited','unavailable')),
      sort_order integer not null default 0,
      active boolean not null default true,
      default_option boolean not null default false,
      required_option boolean not null default false,
      material_option_id uuid references configurable_product_family_options(id) on delete cascade,
      unique(family_id,option_type,label)
    );
    alter table configurable_product_families add column if not exists category varchar(160);
    alter table configurable_product_families add column if not exists images jsonb not null default '[]'::jsonb;
    alter table configurable_product_families add column if not exists version integer not null default 1;
    alter table configurable_product_families add column if not exists archived_at timestamptz;
    alter table configurable_product_family_options add column if not exists default_option boolean not null default false;
    alter table configurable_product_family_options add column if not exists required_option boolean not null default false;
    alter table configurable_product_family_options add column if not exists material_option_id uuid references configurable_product_family_options(id) on delete cascade;
    create table if not exists configurable_product_compatibilities (
      family_id uuid not null references configurable_product_families(id) on delete cascade,
      material_option_id uuid not null references configurable_product_family_options(id) on delete cascade,
      technique_option_id uuid not null references configurable_product_family_options(id) on delete cascade,
      compatible boolean not null default false,
      notes text,
      primary key (family_id,material_option_id,technique_option_id)
    );
    create table if not exists configurable_product_option_dependencies (
      family_id uuid not null references configurable_product_families(id) on delete cascade,
      parent_option_id uuid not null references configurable_product_family_options(id) on delete cascade,
      option_id uuid not null references configurable_product_family_options(id) on delete cascade,
      primary key (family_id,parent_option_id,option_id)
    );
    create table if not exists configurable_product_personalizations (
      id uuid primary key default gen_random_uuid(),
      family_id uuid not null references configurable_product_families(id) on delete cascade,
      code varchar(100) not null,
      label varchar(160) not null,
      field_type varchar(24) not null check (field_type in ('name','text','number','date','qr','logo','image','pdf','svg','ai','vector','color','select')),
      required boolean not null default false,
      max_length integer,
      allowed_extensions text[] not null default '{}',
      max_file_bytes bigint,
      customer_visible boolean not null default true,
      laboratory_visible boolean not null default true,
      options jsonb not null default '[]'::jsonb,
      sort_order integer not null default 0,
      active boolean not null default true,
      unique(family_id,code),
      check (max_length is null or max_length > 0),
      check (max_file_bytes is null or max_file_bytes > 0)
    );
    create table if not exists configurable_product_rules (
      id uuid primary key default gen_random_uuid(),
      family_id uuid not null references configurable_product_families(id) on delete cascade,
      name varchar(240),
      shape_label varchar(160),
      material_label varchar(160) not null,
      finish_label varchar(160),
      technique_label varchar(160) not null,
      active boolean not null default true,
      priority integer not null default 0,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create unique index if not exists configurable_product_rules_signature_idx
      on configurable_product_rules(family_id,coalesce(shape_label,''),material_label,coalesce(finish_label,''),technique_label);
    create table if not exists configurable_product_rule_processes (
      id uuid primary key default gen_random_uuid(),
      rule_id uuid not null references configurable_product_rules(id) on delete cascade,
      process_id uuid references catalog_components(id) on delete set null,
      process_name varchar(240) not null,
      sequence integer not null default 0,
      required boolean not null default true,
      setup_minutes numeric(18,4) not null default 0,
      unit_minutes numeric(18,4) not null default 0,
      minimum_minutes numeric(18,4) not null default 0,
      setup_cost numeric(18,4) not null default 0,
      unit_cost numeric(18,4) not null default 0,
      machine_hour_cost numeric(18,4) not null default 0,
      material_labels jsonb not null default '[]'::jsonb,
      technique_labels jsonb not null default '[]'::jsonb,
      recommendation_note text,
      active boolean not null default true,
      unique(rule_id,sequence),
      check (setup_minutes >= 0 and unit_minutes >= 0 and minimum_minutes >= 0),
      check (setup_cost >= 0 and unit_cost >= 0 and machine_hour_cost >= 0)
    );
    create index if not exists configurable_product_rule_processes_process_idx
      on configurable_product_rule_processes(process_id);
    alter table configurable_product_rule_processes
      add column if not exists material_labels jsonb not null default '[]'::jsonb;
    alter table configurable_product_rule_processes
      add column if not exists technique_labels jsonb not null default '[]'::jsonb;
    alter table configurable_product_rule_processes
      add column if not exists recommendation_note text;
    create table if not exists configurable_product_cost_components (
      id uuid primary key default gen_random_uuid(),
      family_id uuid not null references configurable_product_families(id) on delete cascade,
      component_type varchar(24) not null check (component_type in ('material','accessory','extra')),
      component_id uuid references catalog_components(id) on delete set null,
      label varchar(240) not null,
      unit varchar(24) not null default 'pz',
      quantity_per_product numeric(18,6) not null default 1,
      unit_cost numeric(18,6) not null default 0,
      available boolean not null default true,
      sort_order integer not null default 0,
      check (quantity_per_product >= 0 and unit_cost >= 0)
    );
    create table if not exists configurable_product_extras (
      id uuid primary key default gen_random_uuid(),
      family_id uuid not null references configurable_product_families(id) on delete cascade,
      code varchar(100) not null,
      label varchar(240) not null,
      component_id uuid references catalog_components(id) on delete set null,
      required boolean not null default false,
      active boolean not null default true,
      sale_price numeric(18,6) not null default 0 check (sale_price >= 0),
      quantity_based boolean not null default false,
      sort_order integer not null default 0,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique(family_id,code)
    );
    alter table configurable_product_cost_components
      drop constraint if exists configurable_product_cost_components_component_type_check;
    alter table configurable_product_cost_components
      add constraint configurable_product_cost_components_component_type_check
      check (component_type in ('material','accessory','extra'));
    alter table configurable_product_rules alter column material_label drop not null;
    alter table configurable_product_rules alter column technique_label drop not null;
    create sequence if not exists quote_number_sequence start 1;
    create table if not exists quotes (
      id uuid primary key default gen_random_uuid(),
      number varchar(80) not null unique,
      date date not null default current_date,
      customer_name varchar(300) not null,
      customer_reference varchar(240),
      validity_date date,
      status varchar(24) not null default 'draft'
        check (status in ('draft','sent','accepted','rejected','expired','converted')),
      notes text,
      margin_mode varchar(24) not null default 'markup'
        check (margin_mode in ('margin','markup','manual')),
      margin_value numeric(18,6) not null default 0,
      quote_discount_type varchar(24) not null default 'none'
        check (quote_discount_type in ('none','percentage','fixed')),
      quote_discount_value numeric(18,6) not null default 0,
      internal_total numeric(18,6) not null default 0,
      subtotal numeric(18,6) not null default 0,
      discount_total numeric(18,6) not null default 0,
      total numeric(18,6) not null default 0,
      estimated_minutes numeric(18,4) not null default 0,
      availability_status varchar(24) not null
        check (availability_status in ('available','limited','unavailable')),
      availability_reason text,
      snapshot jsonb not null,
      created_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      check (margin_value >= 0),
      check (quote_discount_value >= 0 and subtotal >= 0 and total >= 0)
    );
    create table if not exists quote_lines (
      id uuid primary key default gen_random_uuid(),
      quote_id uuid not null references quotes(id) on delete cascade,
      position integer not null,
      family_id uuid references configurable_product_families(id) on delete set null,
      description varchar(500) not null,
      quantity numeric(18,6) not null check (quantity > 0),
      unit_internal_cost numeric(18,6) not null default 0,
      internal_cost numeric(18,6) not null default 0,
      pricing_mode varchar(24) not null default 'markup'
        check (pricing_mode in ('margin','markup','manual')),
      pricing_value numeric(18,6) not null default 0,
      manual_price numeric(18,6),
      discount_type varchar(24) not null default 'none'
        check (discount_type in ('none','percentage','fixed')),
      discount_value numeric(18,6) not null default 0,
      gross_total numeric(18,6) not null default 0,
      discount_total numeric(18,6) not null default 0,
      line_total numeric(18,6) not null default 0,
      estimated_minutes numeric(18,4) not null default 0,
      availability_status varchar(24) not null
        check (availability_status in ('available','limited','unavailable')),
      availability_reason text,
      snapshot jsonb not null,
      created_at timestamptz not null default now(),
      unique(quote_id,position)
    );
    create index if not exists quotes_status_date_idx on quotes(status,date desc);
    create index if not exists quotes_customer_idx on quotes(customer_name);
    create index if not exists quote_lines_quote_idx on quote_lines(quote_id,position);
    create table if not exists configurable_catalog_pricing (
      id uuid primary key default gen_random_uuid(),
      family_id uuid not null references configurable_product_families(id) on delete cascade,
      mode varchar(24) not null default 'markup'
        check (mode in ('margin','markup','manual')),
      value numeric(18,6) not null default 0,
      valid_from date,
      valid_to date,
      active boolean not null default true,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create unique index if not exists configurable_catalog_pricing_family_active_idx
      on configurable_catalog_pricing(family_id) where active;
    create table if not exists configurable_catalog_offers (
      id uuid primary key default gen_random_uuid(),
      family_id uuid not null references configurable_product_families(id) on delete cascade,
      shape_label varchar(160),
      material_label varchar(160) not null,
      finish_label varchar(160),
      technique_label varchar(160) not null,
      minimum_quantity integer not null default 1 check (minimum_quantity > 0),
      maximum_quantity integer check (maximum_quantity is null or maximum_quantity > 0),
      quantity_multiple integer not null default 1 check (quantity_multiple > 0),
      standard_working_days integer not null default 1 check (standard_working_days >= 0),
      urgent_available boolean not null default false,
      urgent_working_days integer check (urgent_working_days is null or urgent_working_days >= 0),
      urgent_surcharge_type varchar(20) check (urgent_surcharge_type in ('percentage','per_piece')),
      urgent_surcharge_value numeric(18,6) not null default 0 check (urgent_surcharge_value >= 0),
      active boolean not null default true,
      valid_from date,
      valid_to date,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      check (maximum_quantity is null or maximum_quantity >= minimum_quantity),
      check (urgent_available = false or (urgent_working_days is not null and urgent_surcharge_type is not null))
    );
    create unique index if not exists configurable_catalog_offers_signature_idx
      on configurable_catalog_offers(family_id,coalesce(shape_label,''),material_label,coalesce(finish_label,''),technique_label)
      where active;
    alter table configurable_catalog_offers alter column material_label drop not null;
    alter table configurable_catalog_offers alter column technique_label drop not null;
    alter table configurable_catalog_offers
      add column if not exists selected_parameters jsonb not null default '{}'::jsonb;
    alter table configurable_catalog_offers
      add column if not exists configuration_image jsonb;
    drop index if exists configurable_catalog_offers_signature_idx;
    create unique index configurable_catalog_offers_signature_idx
      on configurable_catalog_offers(
        family_id,
        coalesce(shape_label,''),
        coalesce(material_label,''),
        coalesce(finish_label,''),
        coalesce(technique_label,''),
        selected_parameters
      ) where active;
    create table if not exists configurable_catalog_price_tiers (
      id uuid primary key default gen_random_uuid(),
      offer_id uuid not null references configurable_catalog_offers(id) on delete cascade,
      minimum_quantity integer not null check (minimum_quantity > 0),
      maximum_quantity integer check (maximum_quantity is null or maximum_quantity >= minimum_quantity),
      unit_price numeric(18,6) not null check (unit_price >= 0),
      sort_order integer not null default 0,
      created_at timestamptz not null default now()
    );
    create index if not exists configurable_catalog_price_tiers_offer_idx
      on configurable_catalog_price_tiers(offer_id,minimum_quantity);
    create table if not exists configurable_catalog_delivery_tiers (
      id uuid primary key default gen_random_uuid(),
      offer_id uuid not null references configurable_catalog_offers(id) on delete cascade,
      minimum_quantity integer not null check (minimum_quantity > 0),
      maximum_quantity integer check (maximum_quantity is null or maximum_quantity >= minimum_quantity),
      working_days integer not null check (working_days >= 0),
      sort_order integer not null default 0,
      created_at timestamptz not null default now()
    );
    create index if not exists configurable_catalog_delivery_tiers_offer_idx
      on configurable_catalog_delivery_tiers(offer_id,minimum_quantity);
    create sequence if not exists order_number_sequence start 1;
    create table if not exists configurable_orders (
      id uuid primary key default gen_random_uuid(),
      number varchar(80) not null unique,
      date date not null default current_date,
      customer_name varchar(300) not null,
      customer_reference varchar(240),
      priority varchar(24) not null default 'normal'
        check (priority in ('low','normal','high','urgent')),
      requested_date date,
      expected_delivery_date date,
      urgent boolean not null default false,
      status varchar(24) not null default 'draft'
        check (status in ('draft','confirmed','in_production','ready','delivered','cancelled','archived')),
      internal_notes text,
      customer_notes text,
      internal_total numeric(18,6) not null default 0,
      sale_total numeric(18,6) not null default 0,
      margin_total numeric(18,6) not null default 0,
      estimated_minutes numeric(18,4) not null default 0,
      availability_status varchar(24) not null
        check (availability_status in ('available','limited','unavailable')),
      availability_reason text,
      snapshot jsonb not null,
      created_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create table if not exists configurable_order_lines (
      id uuid primary key default gen_random_uuid(),
      order_id uuid not null references configurable_orders(id) on delete cascade,
      position integer not null,
      family_id uuid references configurable_product_families(id) on delete set null,
      description varchar(500) not null,
      quantity numeric(18,6) not null check (quantity > 0),
      unit_sale_price numeric(18,6) not null default 0,
      urgent boolean not null default false,
      internal_cost numeric(18,6) not null default 0,
      sale_price numeric(18,6) not null default 0,
      margin_value numeric(18,6) not null default 0,
      estimated_minutes numeric(18,4) not null default 0,
      availability_status varchar(24) not null
        check (availability_status in ('available','limited','unavailable')),
      availability_reason text,
      attachments jsonb not null default '[]'::jsonb,
      snapshot jsonb not null,
      created_at timestamptz not null default now(),
      unique(order_id,position)
    );
    create table if not exists configurable_order_processes (
      id uuid primary key default gen_random_uuid(),
      order_line_id uuid not null references configurable_order_lines(id) on delete cascade,
      process_id uuid references catalog_components(id) on delete set null,
      process_name varchar(240) not null,
      sequence integer not null,
      completed boolean not null default false,
      planned_date date,
      operator_name varchar(240),
      assigned_machine_id uuid references laboratory_machines(id) on delete set null,
      snapshot jsonb not null,
      unique(order_line_id,sequence)
    );
    create index if not exists configurable_orders_status_date_idx on configurable_orders(status,date desc);
    create index if not exists configurable_order_lines_order_idx on configurable_order_lines(order_id,position);
    alter table configurable_orders add column if not exists urgent boolean not null default false;
    alter table configurable_order_lines add column if not exists unit_sale_price numeric(18,6) not null default 0;
    alter table configurable_order_lines add column if not exists urgent boolean not null default false;
    update configurable_order_lines l
    set urgent=o.urgent
    from configurable_orders o
    where l.order_id=o.id and l.urgent=false and o.urgent=true;

    insert into product_categories(name,slug,active,sort_order)
    select distinct on (lower(trim(category))) trim(category),
      left(regexp_replace(lower(trim(category)),'[^a-z0-9]+','-','g'),180),true,0
    from configurable_product_families
    where nullif(trim(category),'') is not null
    on conflict do nothing;
    update configurable_product_families f
    set category_id=c.id
    from product_categories c
    where f.category_id is null
      and c.parent_id is null
      and c.slug=left(regexp_replace(lower(trim(f.category)),'[^a-z0-9]+','-','g'),180);

    insert into configurable_product_extras
      (family_id,code,label,component_id,required,active,sale_price,quantity_based,sort_order)
    select c.family_id,
      left(regexp_replace(lower(c.label),'[^a-z0-9]+','-','g'),100),
      c.label,c.component_id,false,c.available,0,false,c.sort_order
    from configurable_product_cost_components c
    where c.component_type='extra'
    on conflict (family_id,code) do nothing;

  `);
}
