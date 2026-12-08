import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { pool } from '../db.js';
import { getBuildInformation } from './statusAdapter.js';
import { writeDevOpsAudit } from './backupService.js';

const execFileAsync = promisify(execFile);
const MAX_RELEASES = 30;
const GIT_TIMEOUT_MS = 5000;

export class VersioningError extends Error {
  constructor(message, statusCode = 503, code = 'VERSIONING_ERROR') {
    super(message);
    this.name = 'VersioningError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const parseGitLog = (value) => String(value || '')
  .split('\x1e')
  .map((record) => record.replace(/^\n|\n$/g, '').split('\x1f'))
  .filter((parts) => parts.length >= 5 && parts[0])
  .map(([commitSha, shortCommit, authorName, committedAt, ...message]) => ({
    commitSha: commitSha.trim(),
    shortCommit: shortCommit.trim(),
    authorName: authorName.trim(),
    committedAt: committedAt.trim(),
    commitMessage: message.join('\x1f').trim(),
  }))
  .filter((item) =>
    /^[0-9a-f]{40}$/i.test(item.commitSha)
    && !Number.isNaN(new Date(item.committedAt).getTime()));

const runGit = async (args) => {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd: process.cwd(),
      timeout: GIT_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });
    return stdout;
  } catch (error) {
    if (error.code === 'ENOENT') throw new VersioningError('Git non disponibile sul server.', 503, 'GIT_UNAVAILABLE');
    throw new VersioningError('Impossibile leggere le versioni Git.', 503, 'GIT_METADATA_UNAVAILABLE');
  }
};

const packageVersion = async () => {
  const packagePath = path.resolve(process.cwd(), 'package.json');
  try {
    return JSON.parse(await readFile(packagePath, 'utf8')).version || null;
  } catch {
    return null;
  }
};

const publicRelease = (row) => ({
  id: row.id,
  environment: row.environment,
  version: row.version,
  commitSha: row.commit_sha,
  shortCommit: row.short_commit,
  branch: row.branch,
  tag: row.tag,
  author: row.author_name,
  commitMessage: row.commit_message,
  committedAt: row.committed_at,
  buildDate: row.build_date,
  artifactFingerprint: row.artifact_fingerprint,
  source: row.source,
  isCurrent: row.is_current,
  workingTreeClean: row.working_tree_clean,
  notes: row.notes,
  discoveredBy: row.discovered_by_name || null,
  discoveredAt: row.discovered_at,
});

const releaseSelect = `
  select r.*,coalesce(u.display_name,u.username) as discovered_by_name
  from devops_releases r
  left join users u on u.id=r.discovered_by`;

export async function listReleases() {
  const { rows } = await pool.query(
    `${releaseSelect}
     where r.environment=$1
     order by r.is_current desc,r.committed_at desc,r.discovered_at desc
     limit $2`,
    [config.appEnvironment, MAX_RELEASES],
  );
  return rows.map(publicRelease);
}

export async function getCurrentRelease() {
  const { rows: [row] } = await pool.query(
    `${releaseSelect}
     where r.environment=$1 and r.is_current
     limit 1`,
    [config.appEnvironment],
  );
  return row ? publicRelease(row) : null;
}

const readGitMetadata = async () => {
  const [log, branch, status, build, version] = await Promise.all([
    runGit(['log', `-${MAX_RELEASES}`, '--format=%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1e']),
    runGit(['branch', '--show-current']),
    runGit(['status', '--porcelain', '--untracked-files=normal']),
    getBuildInformation(),
    packageVersion(),
  ]);
  const releases = parseGitLog(log);
  if (!releases.length) throw new VersioningError('Nessun commit Git rilevato.', 503, 'GIT_HISTORY_EMPTY');
  const changedFiles = status.split('\n').filter(Boolean).length;
  let tag = null;
  try {
    tag = (await runGit(['tag', '--points-at', releases[0].commitSha])).split('\n').filter(Boolean)[0] || null;
  } catch {
    tag = null;
  }
  return {
    releases,
    branch: branch.trim() || 'detached',
    workingTreeClean: changedFiles === 0,
    changedFiles,
    version: process.env.APP_VERSION || version || build.version,
    buildDate: build.buildDate,
    currentTag: tag,
    currentCommit: releases[0].commitSha,
  };
};

export async function refreshReleases(user) {
  const correlationId = randomUUID();
  const metadata = await readGitMetadata();
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(817246391029::bigint)');
    await client.query('update devops_releases set is_current=false,updated_at=now() where environment=$1 and is_current', [config.appEnvironment]);
    const persisted = [];
    for (let index = 0; index < metadata.releases.length; index += 1) {
      const item = metadata.releases[index];
      const isCurrent = item.commitSha === metadata.currentCommit;
      const fingerprint = createHash('sha256').update(`${metadata.version || ''}:${item.commitSha}`).digest('hex');
      const { rows: [row] } = await client.query(
        `insert into devops_releases
          (environment,version,commit_sha,short_commit,branch,tag,author_name,commit_message,committed_at,
           build_date,artifact_fingerprint,source,is_current,working_tree_clean,discovered_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'git',$12,$13,$14)
         on conflict (environment,commit_sha) do update set
           version=excluded.version,
           branch=excluded.branch,
           tag=coalesce(excluded.tag,devops_releases.tag),
           author_name=excluded.author_name,
           commit_message=excluded.commit_message,
           committed_at=excluded.committed_at,
           build_date=coalesce(excluded.build_date,devops_releases.build_date),
           artifact_fingerprint=excluded.artifact_fingerprint,
           is_current=excluded.is_current,
           working_tree_clean=excluded.working_tree_clean,
           discovered_by=coalesce(excluded.discovered_by,devops_releases.discovered_by),
           updated_at=now()
         returning *`,
        [
          config.appEnvironment,
          metadata.version,
          item.commitSha,
          item.shortCommit,
          metadata.branch,
          isCurrent ? metadata.currentTag : null,
          item.authorName,
          item.commitMessage,
          item.committedAt,
          isCurrent ? metadata.buildDate : null,
          fingerprint,
          isCurrent,
          isCurrent ? metadata.workingTreeClean : null,
          user.id,
        ],
      );
      persisted.push(row);
    }
    await writeDevOpsAudit({
      correlationId,
      operation: 'versioning.refreshed',
      userId: user.id,
      status: 'success',
      message: 'Inventario versioni software aggiornato.',
      riskOperation: 'panel.versioning',
      metadata: {
        environment: config.appEnvironment,
        releaseCount: persisted.length,
        currentCommit: metadata.releases[0].shortCommit,
        branch: metadata.branch,
        workingTreeClean: metadata.workingTreeClean,
      },
      db: client,
    });
    await client.query('commit');
    return {
      current: publicRelease(persisted[0]),
      releases: (await listReleases()),
      workingTreeClean: metadata.workingTreeClean,
      changedFiles: metadata.changedFiles,
    };
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}
