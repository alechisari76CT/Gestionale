import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { timingSafeEqual } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { config } from './config.js';
import { closeApplicationPool, initializeDatabase, pool, recoverMissingApplicationDatabase, reopenApplicationPool } from './db.js';
import { addWorkingDays, configurationFeasibility, processMachineAvailability, resolveCatalogCommercials, validateCatalogOffer } from './catalogOrderRules.js';
import { getBuildInformation, getNormalizedInventory, getNormalizedResources, getNormalizedServices } from './devops/statusAdapter.js';
import { BackupServiceError, createManualBackup, listBackups, verifyBackup } from './devops/backupService.js';
import { getBackupScheduleStatus, initializeBackupScheduler, stopBackupScheduler } from './devops/backupScheduler.js';
import { getRiskCatalog } from './devops/riskCatalog.js';
import { activateMaintenance, canModifyDuringMaintenance, deactivateMaintenance, getActiveMaintenance, MaintenanceServiceError } from './devops/maintenanceService.js';
import { cleanupOrphanedRestoreTests, getRestoreTest, listRestoreTests, RestoreTestServiceError, startRestoreTest } from './devops/restoreTestService.js';
import { BackupDownloadError, completeDownload, consumeDownloadToken, createDownloadTicket, failDownload } from './devops/backupDownloadService.js';
import { getCurrentRelease, listReleases, refreshReleases, VersioningError } from './devops/versioningService.js';
import { executeDeploy, getDeployJob, getDeployJobEvents, listDeployJobs, previewDeploy, recoverInterruptedDeployJobs, DeployServiceError } from './devops/deployService.js';
import { createRollbackChallenge, executeRollback, previewRollback, RollbackServiceError } from './devops/rollbackService.js';
import {
  createDatabaseRestoreChallenge,
  executeDatabaseRestore,
  listEligibleRestoreBackups,
  previewDatabaseRestore,
  recoverInterruptedDatabaseRestoreJobs,
  DatabaseRestoreError,
} from './devops/databaseRestoreService.js';
import { cleanupLocalPublishPreviews, previewLocalPublish, publishLocalSoftware, LocalPublishError } from './devops/localPublishService.js';
import { receiveAndDeployPackage, requestPackageUploadTicket, PackageUploadError } from './devops/packageUploadService.js';
import {
  getApplicationUpdateEvents,
  getApplicationUpdateJob,
  startApplicationUpdate,
  ApplicationUpdateError,
} from './devops/applicationUpdateService.js';
import {
  getSynchronizationActor,
  getSynchronizationEvents,
  getSynchronizationJob,
  getSynchronizationStatus,
  prepareArchiveSynchronizationExport,
  prepareSoftwareSynchronizationExport,
  restoreIncomingSynchronizationArchive,
  runVerifiedBackup,
  startSynchronization,
  SynchronizationError,
  recoverInterruptedSynchronizationJobs,
} from './devops/synchronizationService.js';
import {
  deleteSynchronizationConfiguration,
  publicSynchronizationConfiguration,
  resolveSynchronizationConfiguration,
  saveSynchronizationConfiguration,
  testSynchronizationConnection,
  SynchronizationConfigurationError,
} from './devops/synchronizationConfigurationService.js';

await recoverMissingApplicationDatabase();
await initializeDatabase();
const app = express();
const changes = new EventEmitter();
const allowedOrigins = config.corsOrigin.split(',').map((origin) => origin.trim()).filter(Boolean);
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('Origin non autorizzata dal server Gestionale.'));
  },
  credentials: true,
}));
app.use(express.json({ limit: '5mb' }));

const publicUser = (user) => ({
  id: user.id,
  username: user.username,
  display_name: user.display_name,
  role: user.role,
  active: user.active,
  email: user.email,
  whatsapp: user.whatsapp,
  is_test: Boolean(user.is_test),
  must_change_password: Boolean(user.must_change_password),
  permissions: user.permissions || {},
});
const isRoomAssistant = (user) => user?.role === 'user' && user?.permissions?.category === 'room_assistant';
const localDateKey = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};
const sqlDate = (value) => {
  if (!value) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) return localDateKey(value);
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isNaN(date.getTime())) return date.toISOString().slice(0, 10);
  return raw.slice(0, 10);
};
const auditMovementSnapshot = (movement = {}) => ({
  id: movement.id,
  date: movement.date,
  destination: movement.destination || movement.register,
  direction: movement.direction,
  amount: movement.amount,
  supplier: movement.supplier,
  supplierId: movement.supplierId || movement.supplier_id,
  counterpartyType: movement.counterpartyType,
  counterpartyId: movement.counterpartyId,
  counterpartyName: movement.counterpartyName,
  description: movement.description,
  attachment: movement.attachment
    ? { name: movement.attachment.name, type: movement.attachment.type }
    : null,
  allocations: movement.allocations,
  area: movement.area,
});

const TRANSFER_INDEX_KEY = 'cash-satellite-transfer-index';
const OFFICIAL_CASH_KEYS = new Set([
  'cash-manual-costs',
  'cash-transfers',
  'cash-opening-balances',
  TRANSFER_INDEX_KEY,
]);
const canAccessWorkspaceKey = (user, key) => user?.role === 'admin' || !OFFICIAL_CASH_KEYS.has(key);
const emptyTransferIndex = () => ({
  version: 1,
  updatedAt: new Date().toISOString(),
  byOfficialMovementId: {},
  bySatelliteMovementId: {},
  bySatelliteCashId: {},
});

const assertConsistentTransferIndex = (index) => {
  const result = index?.version === 1 ? index : emptyTransferIndex();
  const errors = [];
  for (const [officialId, relation] of Object.entries(result.byOfficialMovementId || {})) {
    if (!relation?.satelliteCashId || !relation?.transferType) errors.push(`Relazione ufficiale incompleta: ${officialId}`);
    if (relation.officialMovementId && relation.officialMovementId !== officialId) errors.push(`ID ufficiale incoerente: ${officialId}`);
    if (relation.satelliteMovementId) {
      const reverse = result.bySatelliteMovementId?.[relation.satelliteMovementId];
      if (reverse?.officialMovementId !== officialId) errors.push(`Relazione inversa incoerente: ${relation.satelliteMovementId}`);
    }
  }
  for (const [satelliteId, relation] of Object.entries(result.bySatelliteMovementId || {})) {
    if (!relation?.officialMovementId) errors.push(`Movimento satellite senza ufficiale: ${satelliteId}`);
    const direct = result.byOfficialMovementId?.[relation.officialMovementId];
    if (direct?.satelliteMovementId !== satelliteId) errors.push(`Relazione diretta incoerente: ${satelliteId}`);
  }
  for (const [cashId, cashRelation] of Object.entries(result.bySatelliteCashId || {})) {
    const openings = cashRelation.openingOfficialMovementId ? 1 : 0;
    const returns = cashRelation.returnOfficialMovementId ? 1 : 0;
    if (openings > 1 || returns > 1) errors.push(`Apertura/rientro duplicati per cassa: ${cashId}`);
  }
  if (errors.length) throw new Error(`Errore coerenza collegamenti: ${errors[0]}`);
  return result;
};

const transferIndexFromOfficialMovements = (costs) => {
  const index = emptyTransferIndex();
  (costs || []).filter((movement) => movement.satelliteCashId).forEach((movement) => {
    const relation = {
      officialMovementId: movement.id,
      satelliteCashId: movement.satelliteCashId,
      satelliteMovementId: movement.satelliteMovementId || null,
      transferType: movement.transferType,
      transferDate: movement.transferDate || movement.date,
      officialDate: movement.date,
    };
    if (index.byOfficialMovementId[movement.id] || (movement.satelliteMovementId && index.bySatelliteMovementId[movement.satelliteMovementId])) {
      throw new Error(`Collegamento duplicato rilevato per il movimento ${movement.id}`);
    }
    index.byOfficialMovementId[movement.id] = relation;
    if (movement.satelliteMovementId) index.bySatelliteMovementId[movement.satelliteMovementId] = relation;
    const cash = index.bySatelliteCashId[movement.satelliteCashId] ||= {
      satelliteCashId: movement.satelliteCashId,
      openingOfficialMovementId: null,
      returnOfficialMovementId: null,
      movementOfficialMovementIds: [],
      satelliteMovementIds: [],
    };
    if (movement.transferType === 'opening') {
      if (cash.openingOfficialMovementId) throw new Error(`Cassa ${movement.satelliteCashId} con più affidamenti`);
      cash.openingOfficialMovementId = movement.id;
    } else if (movement.transferType === 'return') {
      if (cash.returnOfficialMovementId) throw new Error(`Cassa ${movement.satelliteCashId} con più rientri`);
      cash.returnOfficialMovementId = movement.id;
    } else {
      cash.movementOfficialMovementIds.push(movement.id);
      if (movement.satelliteMovementId) cash.satelliteMovementIds.push(movement.satelliteMovementId);
    }
  });
  return assertConsistentTransferIndex(index);
};

async function ensureAdmin() {
  const existing = await pool.query('select id from users where lower(username)=lower($1)', [config.adminUsername]);
  if (existing.rowCount) return;
  if (!config.adminPassword) throw new Error('ADMIN_PASSWORD mancante per creare il primo amministratore.');
  const passwordHash = await bcrypt.hash(config.adminPassword, 12);
  await pool.query(
    'insert into users (username, display_name, password_hash, role) values ($1,$2,$3,$4)',
    [config.adminUsername, 'Amministratore', passwordHash, 'admin'],
  );
}

async function restoreSatelliteTransferLinks() {
  const { rows: [workspace] } = await pool.query("select value from workspace_data where workspace_id='principale' and key='cash-manual-costs'");
  if (!workspace?.value) return;
  const costs = JSON.parse(workspace.value);
  const { rows: cashes } = await pool.query(
    "select s.*, u.display_name as operator_name from satellite_cash s join users u on u.id=s.operator_id where s.status='approved'",
  );
  let changed = false;
  for (const cash of cashes) {
    const { rows: movements } = await pool.query(
      "select id,date::text as date,direction,amount,register,description from satellite_cash_movements where satellite_cash_id=$1",
      [cash.id],
    );
    costs.forEach((cost) => {
      if (cost.description === `Affidamento cassa satellite · ${cash.operator_name}` && !cost.satelliteCashId) {
        Object.assign(cost, { satelliteCashId: cash.id, transferType: 'opening' });
        changed = true;
      }
      if (cost.description === `Rientro cassa satellite · ${cash.operator_name}` && !cost.satelliteCashId) {
        Object.assign(cost, { satelliteCashId: cash.id, transferType: 'return' });
        changed = true;
      }
      const source = movements.find((movement) =>
        cost.satellite_operator === cash.operator_name
        && cost.description === movement.description
        && cost.date === movement.date
        && cost.direction === movement.direction
        && Math.abs(Number(cost.amount) - Number(movement.amount)) < 0.001
      );
      if (source && !cost.satelliteMovementId) {
        Object.assign(cost, { satelliteCashId: cash.id, satelliteMovementId: source.id, transferType: 'movement' });
        changed = true;
      }
    });
  }
  if (changed) {
    await pool.query("update workspace_data set value=$1,updated_at=now() where workspace_id='principale' and key='cash-manual-costs'", [JSON.stringify(costs)]);
  }
  const rebuiltIndex = transferIndexFromOfficialMovements(costs);
  const { rows: [storedIndex] } = await pool.query("select value from workspace_data where workspace_id='principale' and key=$1", [TRANSFER_INDEX_KEY]);
  const { rows: [auditRow] } = await pool.query("select value from workspace_data where workspace_id='principale' and key='cash-satellite-movement-audit'");
  let movementAudit = {};
  try { movementAudit = auditRow?.value ? JSON.parse(auditRow.value) : {}; } catch { movementAudit = {}; }
  let stored = null;
  try { stored = storedIndex?.value ? assertConsistentTransferIndex(JSON.parse(storedIndex.value)) : null; } catch (error) {
    console.error('Indice trasferimenti incoerente; ricostruzione richiesta.', error.message);
  }
  if (!stored || Object.keys(stored.byOfficialMovementId || {}).length !== Object.keys(rebuiltIndex.byOfficialMovementId || {}).length) {
    await pool.query(
      `insert into workspace_data (workspace_id,key,value,updated_at) values ('principale',$1,$2,now())
       on conflict (workspace_id,key) do update set value=excluded.value,updated_at=now()`,
      [TRANSFER_INDEX_KEY, JSON.stringify(rebuiltIndex)],
    );
  }
}

const authenticate = async (request, response, next) => {
  try {
    const token = String(request.headers.authorization || '').replace(/^Bearer\s+/i, '') || String(request.query.token || '');
    const payload = jwt.verify(token, config.jwtSecret);
    const { rows: [user] } = await pool.query('select * from users where id=$1', [payload.sub]);
    if (!user?.active) return response.status(401).json({ message: 'Accesso non autorizzato.' });
    request.user = user;
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method) && !canModifyDuringMaintenance(user, request.path)) {
      const maintenance = await getActiveMaintenance();
      if (maintenance.active) {
        return response.status(503).json({
          code: 'MAINTENANCE_MODE_ACTIVE',
          message: `Sistema in manutenzione. ${maintenance.reason}`,
          maintenance,
        });
      }
    }
    next();
  } catch {
    response.status(401).json({ message: 'Sessione scaduta o non valida.' });
  }
};
const adminOnly = (request, response, next) => {
  if (request.user.role !== 'admin') return response.status(403).json({ message: 'Richiesto accesso amministratore.' });
  next();
};
const devOpsReadOnly = (request, response, next) => {
  if (!['admin', 'super_admin'].includes(request.user.role)) {
    return response.status(403).json({ message: 'Richiesto accesso DevOps.' });
  }
  next();
};
const uploadPublisherOnly = async (request, response, next) => {
  let uploadSecret = '';
  try {
    uploadSecret = (await resolveSynchronizationConfiguration()).uploadSecret;
  } catch {
    return response.status(503).json({ message: 'Configurazione pubblicazione non disponibile.' });
  }
  const expected = Buffer.from(uploadSecret);
  const received = Buffer.from(String(request.headers['x-devops-upload-secret'] || ''));
  const valid = expected.length > 0 && expected.length === received.length && timingSafeEqual(expected, received);
  if (!valid) return response.status(403).json({ message: 'Credenziali pubblicazione non valide.' });
  next();
};
const superAdminOnly = (request, response, next) => {
  if (request.user.role !== 'super_admin') return response.status(403).json({ message: 'Richiesto accesso super amministratore.' });
  next();
};

app.post('/api/auth/login', async (request, response) => {
  const username = String(request.body.username || '').trim();
  const password = String(request.body.password || '');
  const { rows: [user] } = await pool.query('select * from users where lower(username)=lower($1)', [username]);
  if (!user?.active || !(await bcrypt.compare(password, user.password_hash))) {
    return response.status(401).json({ message: 'Credenziali non valide.' });
  }
  const token = jwt.sign({ sub: user.id, role: user.role }, config.jwtSecret, { expiresIn: '12h' });
  response.json({ token, user: publicUser(user) });
});

app.get('/api/auth/me', authenticate, (request, response) => response.json({ user: publicUser(request.user) }));
app.get('/api/health', async (_request, response) => {
  try {
    await pool.query('select 1');
    response.json({
      status: 'ok',
      environment: config.appEnvironment,
      timestamp: new Date().toISOString(),
    });
  } catch {
    response.status(503).json({ status: 'unavailable' });
  }
});
app.get('/api/devops/maintenance', authenticate, async (_request, response) => {
  try {
    response.json({ maintenance: await getActiveMaintenance(), capturedAt: new Date().toISOString() });
  } catch {
    response.status(503).json({ message: 'Stato manutenzione temporaneamente non disponibile.' });
  }
});
app.get('/api/sync/status', authenticate, devOpsReadOnly, async (_request, response) => {
  try {
    response.json(await getSynchronizationStatus(_request.headers.host));
  } catch (error) {
    console.error('Stato sincronizzazione non disponibile.', error.message);
    response.status(503).json({ message: 'Stato sincronizzazione non disponibile.' });
  }
});
app.get('/api/sync/configuration', authenticate, devOpsReadOnly, async (_request, response) => {
  try {
    response.json(await publicSynchronizationConfiguration({ reveal: true }));
  } catch (error) {
    if (error instanceof SynchronizationConfigurationError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    return response.status(500).json({ message: 'Configurazione sincronizzazione non disponibile.' });
  }
});
app.put('/api/sync/configuration', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    await saveSynchronizationConfiguration(request.body);
    response.json({
      configuration: await publicSynchronizationConfiguration({ reveal: true }),
      message: 'Configurazione sincronizzazione salvata in formato cifrato.',
    });
  } catch (error) {
    if (error instanceof SynchronizationConfigurationError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    return response.status(500).json({ message: 'Salvataggio configurazione non riuscito.' });
  }
});
app.delete('/api/sync/configuration', authenticate, devOpsReadOnly, async (_request, response) => {
  try {
    await deleteSynchronizationConfiguration();
    response.json({ configuration: await publicSynchronizationConfiguration({ reveal: true }) });
  } catch (error) {
    return response.status(500).json({ message: 'Cancellazione configurazione non riuscita.' });
  }
});
app.post('/api/sync/configuration/test', authenticate, devOpsReadOnly, async (_request, response) => {
  try {
    response.json(await testSynchronizationConnection());
  } catch (error) {
    if (error instanceof SynchronizationConfigurationError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    return response.status(502).json({ message: 'Test connessione non riuscito.' });
  }
});
app.post('/api/sync/backup', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    const result = await runVerifiedBackup(request.user);
    response.status(201).json({
      backup: result.backup,
      restoreTest: result.restoreTest,
      message: 'Backup creato, verificato e provato con ripristino temporaneo.',
    });
  } catch (error) {
    if (error instanceof SynchronizationError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Backup sincronizzazione non riuscito.', error.message);
    return response.status(500).json({ message: error.message || 'Backup non riuscito.' });
  }
});
app.post('/api/sync/start', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    response.status(202).json({
      job: await startSynchronization(request.user, request.body.kind, request.body.direction, {
        requestHost: request.headers.host,
      }),
    });
  } catch (error) {
    if (error instanceof SynchronizationError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Avvio sincronizzazione non riuscito.', error.message);
    return response.status(500).json({ message: 'Avvio sincronizzazione non riuscito.' });
  }
});
app.get('/api/sync/:id', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    const [job, events] = await Promise.all([
      getSynchronizationJob(request.params.id),
      getSynchronizationEvents(request.params.id),
    ]);
    response.json({ job, events });
  } catch (error) {
    if (error instanceof SynchronizationError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    return response.status(500).json({ message: 'Stato sincronizzazione non disponibile.' });
  }
});
app.post('/api/admin/update', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    if (request.body?.confirmation !== 'AGGIORNA APPLICAZIONE') {
      return response.status(422).json({
        code: 'APPLICATION_UPDATE_CONFIRMATION_INVALID',
        message: 'Conferma aggiornamento non valida.',
      });
    }
    response.status(202).json({ job: await startApplicationUpdate(request.user) });
  } catch (error) {
    if (error instanceof ApplicationUpdateError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Avvio aggiornamento applicazione non riuscito.', error.message);
    return response.status(500).json({ message: 'Avvio aggiornamento applicazione non riuscito.' });
  }
});
app.get('/api/admin/update/:id', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    const [job, events] = await Promise.all([
      getApplicationUpdateJob(request.params.id),
      getApplicationUpdateEvents(request.params.id),
    ]);
    response.json({ job, events, capturedAt: new Date().toISOString() });
  } catch (error) {
    if (error instanceof ApplicationUpdateError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    return response.status(500).json({ message: 'Stato aggiornamento applicazione non disponibile.' });
  }
});
app.post('/api/devops/maintenance/activate', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    response.status(201).json({ maintenance: await activateMaintenance(request.user, request.body) });
  } catch (error) {
    if (error instanceof MaintenanceServiceError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Attivazione Maintenance Mode non riuscita.', error.message);
    return response.status(500).json({ message: 'Attivazione manutenzione non riuscita.' });
  }
});
app.post('/api/devops/maintenance/deactivate', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    response.json({ maintenance: await deactivateMaintenance(request.user, request.body) });
  } catch (error) {
    if (error instanceof MaintenanceServiceError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Disattivazione Maintenance Mode non riuscita.', error.message);
    return response.status(500).json({ message: 'Disattivazione manutenzione non riuscita.' });
  }
});
app.get('/api/devops/risks', authenticate, devOpsReadOnly, (_request, response) => {
  response.json({ ...getRiskCatalog(), capturedAt: new Date().toISOString() });
});
app.get('/api/devops/status', authenticate, devOpsReadOnly, async (_request, response) => {
  try {
    const [application, services] = await Promise.all([getBuildInformation(), getNormalizedServices()]);
    response.json({ application, services, capturedAt: new Date().toISOString() });
  } catch {
    response.status(503).json({ message: 'Stato sistema temporaneamente non disponibile.' });
  }
});
app.post('/api/devops/publish/preview', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    response.json({ preview: await previewLocalPublish(request.user) });
  } catch (error) {
    if (error instanceof LocalPublishError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Preview pubblicazione Mac non riuscita.', error.message);
    return response.status(500).json({ message: 'Anteprima pubblicazione non riuscita.' });
  }
});
app.post('/api/devops/publish', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    response.status(202).json(await publishLocalSoftware(
      request.user,
      request.body.previewId,
      request.body.confirmation,
    ));
  } catch (error) {
    if (error instanceof LocalPublishError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Pubblicazione Mac non riuscita.', error.message);
    return response.status(500).json({ message: 'Pubblicazione software non riuscita.' });
  }
});
app.post('/api/devops/upload-ticket', uploadPublisherOnly, async (request, response) => {
  try {
    response.status(201).json(await requestPackageUploadTicket({
      manifest: request.body.manifest,
      checksumSha256: request.body.checksumSha256,
      sizeBytes: request.body.sizeBytes,
      publisherId: request.body.publisherId,
      publisherName: request.body.publisherName,
    }));
  } catch (error) {
    if (error instanceof PackageUploadError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Creazione ticket upload non riuscita.', error.message);
    return response.status(500).json({ message: 'Ticket upload non riuscito.' });
  }
});
app.post(
  '/api/devops/upload-package',
  uploadPublisherOnly,
  express.raw({ type: 'application/zip', limit: config.publishMaxCompressedBytes }),
  async (request, response) => {
    try {
      response.status(200).json(await receiveAndDeployPackage(
        String(request.headers['x-devops-upload-token'] || ''),
        request.body,
      ));
    } catch (error) {
      if (error instanceof PackageUploadError) {
        return response.status(error.statusCode).json({ message: error.message, code: error.code });
      }
      console.error('Deploy upload package non riuscito.', error.message);
      return response.status(500).json({ message: 'Deploy package non riuscito.' });
    }
  },
);
app.post('/api/devops/sync/software-export', uploadPublisherOnly, async (request, response) => {
  let prepared = null;
  try {
    const user = await getSynchronizationActor(request.body.publisherId, request.body.publisherName);
    prepared = await prepareSoftwareSynchronizationExport(user);
    response.set({
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="gestionale-${prepared.manifest.version}.zip"`,
      'Content-Length': String(prepared.sizeBytes),
      'X-Sync-Checksum': prepared.manifest.checksumSha256,
      'X-Sync-Manifest': Buffer.from(JSON.stringify(prepared.manifest)).toString('base64'),
      'X-Sync-Backup-Id': prepared.preventive.backup.id,
      'Cache-Control': 'no-store, max-age=0',
    });
    await pipeline(createReadStream(prepared.zipPath), response);
  } catch (error) {
    if (!response.headersSent) {
      if (error instanceof SynchronizationError) {
        return response.status(error.statusCode).json({ message: error.message, code: error.code });
      }
      return response.status(500).json({ message: error.message || 'Esportazione applicazione non riuscita.' });
    }
    response.destroy(error);
  } finally {
    if (prepared) await rm(prepared.temporaryRoot, { recursive: true, force: true });
  }
});
app.post('/api/devops/sync/archives-export', uploadPublisherOnly, async (request, response) => {
  try {
    const user = await getSynchronizationActor(request.body.publisherId, request.body.publisherName);
    const exported = await prepareArchiveSynchronizationExport(user);
    response.set({
      'Content-Type': 'application/gzip',
      'Content-Disposition': `attachment; filename="${exported.backup.file_name}"`,
      'Content-Length': String(exported.backup.size_bytes),
      'X-Sync-Checksum': exported.backup.checksum_sha256,
      'X-Sync-Backup-Id': exported.backup.id,
      'Cache-Control': 'no-store, max-age=0',
    });
    await pipeline(createReadStream(exported.backup.storage_path), response);
  } catch (error) {
    if (!response.headersSent) {
      if (error instanceof SynchronizationError) {
        return response.status(error.statusCode).json({ message: error.message, code: error.code });
      }
      return response.status(500).json({ message: error.message || 'Esportazione archivi non riuscita.' });
    }
    response.destroy(error);
  }
});
app.post(
  '/api/devops/sync/archives-import',
  uploadPublisherOnly,
  express.raw({ type: ['application/gzip', 'application/octet-stream'], limit: '2gb' }),
  async (request, response) => {
    try {
      let publisherName = String(request.headers['x-sync-publisher-name'] || '');
      try { publisherName = decodeURIComponent(publisherName); } catch {}
      const user = await getSynchronizationActor(
        request.headers['x-sync-publisher-id'],
        publisherName,
      );
      response.json(await restoreIncomingSynchronizationArchive({
        body: request.body,
        checksumSha256: request.headers['x-sync-checksum-sha256'],
        fileName: request.headers['x-sync-file-name'],
        user,
      }));
    } catch (error) {
      if (error instanceof SynchronizationError) {
        return response.status(error.statusCode).json({ message: error.message, code: error.code });
      }
      console.error('Importazione archivi sincronizzazione non riuscita.', error.message);
      return response.status(500).json({ message: error.message || 'Importazione archivi non riuscita.' });
    }
  },
);
app.get('/api/devops/releases/current', authenticate, devOpsReadOnly, async (_request, response) => {
  try {
    response.json({ release: await getCurrentRelease(), capturedAt: new Date().toISOString() });
  } catch (error) {
    console.error('Versione corrente DevOps non disponibile.', error.message);
    response.status(503).json({ message: 'Versione corrente temporaneamente non disponibile.' });
  }
});
app.get('/api/devops/releases', authenticate, devOpsReadOnly, async (_request, response) => {
  try {
    response.json({ releases: await listReleases(), capturedAt: new Date().toISOString() });
  } catch (error) {
    console.error('Inventario versioni DevOps non disponibile.', error.message);
    response.status(503).json({ message: 'Inventario versioni temporaneamente non disponibile.' });
  }
});
app.post('/api/devops/releases/refresh', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    response.json(await refreshReleases(request.user));
  } catch (error) {
    if (error instanceof VersioningError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Refresh versioni DevOps non riuscito.', error.message);
    return response.status(500).json({ message: 'Aggiornamento inventario versioni non riuscito.' });
  }
});
app.post('/api/devops/deploys/preview', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    const job = await previewDeploy(request.user, request.body.releaseId, request.body.maintenance === true);
    response.status(201).json({ job });
  } catch (error) {
    if (error instanceof DeployServiceError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Preview deploy DevOps non riuscita.', error.message);
    return response.status(500).json({ message: 'Anteprima deploy non riuscita.' });
  }
});
app.post('/api/devops/deploys/:jobId', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    response.status(202).json(await executeDeploy(request.params.jobId, request.user, request.body));
  } catch (error) {
    if (error instanceof DeployServiceError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Avvio deploy DevOps non riuscito.', error.message);
    return response.status(500).json({ message: 'Avvio deploy non riuscito.' });
  }
});
app.post('/api/devops/rollbacks/preview', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    response.status(201).json({ job: await previewRollback(request.user, request.body.releaseId) });
  } catch (error) {
    if (error instanceof RollbackServiceError || error instanceof DeployServiceError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Preview rollback DevOps non riuscita.', error.message);
    return response.status(500).json({ message: 'Anteprima rollback non riuscita.' });
  }
});
app.post('/api/devops/rollbacks/challenge', authenticate, devOpsReadOnly, superAdminOnly, async (request, response) => {
  try {
    response.status(201).json({ challenge: await createRollbackChallenge(request.user, request.body.releaseId, request.body.password) });
  } catch (error) {
    if (error instanceof RollbackServiceError) return response.status(error.statusCode).json({ message: error.message, code: error.code });
    console.error('Challenge rollback DevOps non riuscito.', error.message);
    return response.status(500).json({ message: 'Creazione challenge rollback non riuscita.' });
  }
});
app.post('/api/devops/rollbacks/:jobId', authenticate, devOpsReadOnly, superAdminOnly, async (request, response) => {
  try {
    response.status(202).json(await executeRollback(request.user, request.params.jobId, request.body));
  } catch (error) {
    if (error instanceof RollbackServiceError || error instanceof DeployServiceError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Avvio rollback DevOps non riuscito.', error.message);
    return response.status(500).json({ message: 'Avvio rollback non riuscito.' });
  }
});
app.get('/api/devops/restores/eligible-backups', authenticate, devOpsReadOnly, async (_request, response) => {
  try {
    response.json({ backups: await listEligibleRestoreBackups(), capturedAt: new Date().toISOString() });
  } catch {
    response.status(503).json({ message: 'Inventario backup ripristinabili non disponibile.' });
  }
});
app.post('/api/devops/restores/preview', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    response.status(201).json({ job: await previewDatabaseRestore(request.user, request.body.backupId) });
  } catch (error) {
    if (error instanceof DatabaseRestoreError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Preview restore archivi non riuscita.', error.message);
    return response.status(500).json({ message: 'Anteprima restore archivi non riuscita.' });
  }
});
app.post('/api/devops/restores/challenge', authenticate, devOpsReadOnly, superAdminOnly, async (request, response) => {
  try {
    response.status(201).json({ challenge: await createDatabaseRestoreChallenge(request.user, request.body.jobId, request.body.password) });
  } catch (error) {
    if (error instanceof DatabaseRestoreError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Challenge restore archivi non riuscito.', error.message);
    return response.status(500).json({ message: 'Creazione challenge restore non riuscita.' });
  }
});
app.post('/api/devops/restores/:jobId', authenticate, devOpsReadOnly, superAdminOnly, async (request, response) => {
  try {
    response.status(202).json(await executeDatabaseRestore(request.user, request.params.jobId, request.body));
  } catch (error) {
    if (error instanceof DatabaseRestoreError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Avvio restore archivi non riuscito.', error.message);
    return response.status(500).json({ message: 'Avvio restore archivi non riuscito.' });
  }
});
app.get('/api/devops/jobs', authenticate, devOpsReadOnly, async (_request, response) => {
  try {
    response.json({ jobs: await listDeployJobs(), capturedAt: new Date().toISOString() });
  } catch {
    response.status(503).json({ message: 'Elenco job DevOps non disponibile.' });
  }
});
app.get('/api/devops/jobs/:id', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    response.json({ job: await getDeployJob(request.params.id) });
  } catch (error) {
    if (error instanceof DeployServiceError) return response.status(error.statusCode).json({ message: error.message, code: error.code });
    return response.status(500).json({ message: 'Stato job DevOps non disponibile.' });
  }
});
app.get('/api/devops/jobs/:id/events', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    response.json({ events: await getDeployJobEvents(request.params.id), capturedAt: new Date().toISOString() });
  } catch (error) {
    if (error instanceof DeployServiceError) return response.status(error.statusCode).json({ message: error.message, code: error.code });
    return response.status(500).json({ message: 'Log job DevOps non disponibile.' });
  }
});
app.get('/api/devops/monitor', authenticate, devOpsReadOnly, async (_request, response) => {
  try {
    const resources = await getNormalizedResources();
    const services = await getNormalizedServices();
    response.json({ ...resources, services, capturedAt: new Date().toISOString() });
  } catch {
    response.status(503).json({ message: 'Monitor sistema temporaneamente non disponibile.' });
  }
});
app.get('/api/devops/inventory', authenticate, devOpsReadOnly, async (_request, response) => {
  try {
    const inventory = await getNormalizedInventory(config);
    response.json({ ...inventory, capturedAt: new Date().toISOString() });
  } catch {
    response.status(503).json({ message: 'Inventario DevOps temporaneamente non disponibile.' });
  }
});
app.get('/api/devops/backups', authenticate, devOpsReadOnly, async (_request, response) => {
  try {
    const [backups, schedule] = await Promise.all([listBackups(), getBackupScheduleStatus()]);
    response.json({ backups, schedule, capturedAt: new Date().toISOString() });
  } catch (error) {
    console.error('Impossibile leggere inventario backup DevOps.', error.message);
    response.status(503).json({ message: 'Inventario backup temporaneamente non disponibile.' });
  }
});
app.post('/api/devops/backups/:id/download-ticket', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    const ticket = await createDownloadTicket(request.params.id, request.user, request.body, {
      ip: request.ip,
      userAgent: request.headers['user-agent'],
    });
    response.status(201).json({ ticket });
  } catch (error) {
    if (error instanceof BackupDownloadError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Creazione ticket download non riuscita.', error.message);
    return response.status(500).json({ message: 'Creazione ticket download non riuscita.' });
  }
});
app.get('/api/devops/backup-downloads/:token', async (request, response) => {
  let download = null;
  const startedAt = Date.now();
  try {
    download = await consumeDownloadToken(request.params.token);
    response.set({
      'Content-Type': 'application/gzip',
      'Content-Disposition': `attachment; filename="${download.downloadName}"`,
      'Content-Length': String(download.sizeBytes),
      'Cache-Control': 'no-store, max-age=0',
      'Pragma': 'no-cache',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    await pipeline(createReadStream(download.storagePath), response);
    await completeDownload(download, startedAt);
  } catch (error) {
    if (error.download) await failDownload(error.download, error.message).catch(() => {});
    else if (download) await failDownload(download).catch(() => {});
    if (!response.headersSent) {
      if (error instanceof BackupDownloadError) {
        return response.status(error.statusCode).json({ message: error.message, code: error.code });
      }
      return response.status(500).json({ message: 'Download backup non riuscito.' });
    }
    response.destroy(error);
  }
});
app.post('/api/devops/backups', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    const backup = await createManualBackup(request.user);
    response.status(201).json({ backup });
  } catch (error) {
    if (error instanceof BackupServiceError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Creazione backup DevOps non riuscita.', error.message);
    return response.status(500).json({ message: 'Creazione backup non riuscita.' });
  }
});
app.post('/api/devops/backups/:id/verify', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    response.json({ backup: await verifyBackup(request.params.id, request.user) });
  } catch (error) {
    if (error instanceof BackupServiceError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Verifica integrità backup DevOps non riuscita.', error.message);
    return response.status(500).json({ message: 'Verifica integrità non riuscita.' });
  }
});
app.post('/api/devops/backups/:id/test-restore', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    const test = await startRestoreTest(request.params.id, request.user);
    response.status(201).json({ test });
  } catch (error) {
    if (error instanceof RestoreTestServiceError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Test Restore DevOps non riuscito.', error.message);
    return response.status(500).json({ message: 'Test Restore non riuscito.' });
  }
});
app.get('/api/devops/backups/:id/restore-tests', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    response.json({ tests: await listRestoreTests(request.params.id), capturedAt: new Date().toISOString() });
  } catch (error) {
    if (error instanceof RestoreTestServiceError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Inventario Test Restore non disponibile.', error.message);
    return response.status(503).json({ message: 'Inventario Test Restore non disponibile.' });
  }
});
app.get('/api/devops/restore-tests/:id', authenticate, devOpsReadOnly, async (request, response) => {
  try {
    response.json({ test: await getRestoreTest(request.params.id) });
  } catch (error) {
    if (error instanceof RestoreTestServiceError) {
      return response.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error('Stato Test Restore non disponibile.', error.message);
    return response.status(503).json({ message: 'Stato Test Restore non disponibile.' });
  }
});
const b2bClientResponse = (row) => ({
  id: row.id,
  businessName: row.business_name,
  contactSurname: row.contact_surname,
  contactFirstName: row.contact_first_name,
  taxId: row.tax_id,
  address: row.address,
  locality: row.locality,
  postalCode: row.postal_code,
  whatsapp: row.whatsapp || '',
  email: row.email || '',
  electronicInvoice: row.electronic_invoice,
  uniqueCode: row.unique_code || '',
  businessType: row.business_type,
  hasFixedHours: row.has_fixed_hours,
  openingHours: row.opening_hours || [],
  deliveryMessage: row.delivery_message || '',
  deliveryEligible: row.delivery_eligible,
  active: row.active,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  credential: row.credential_username ? {
    username: row.credential_username,
    active: row.credential_active,
    mustChangePassword: row.credential_must_change_password,
    lastLoginAt: row.credential_last_login_at,
  } : null,
});
const deliveryEligibility = async (body) => {
  const { rows: [settings] } = await pool.query('select * from b2b_delivery_settings where id=1');
  const postalCode = String(body.postalCode || '').trim();
  const allowed = (settings?.allowed_postal_codes || []).includes(postalCode);
  if (!allowed) return {
    eligible: false,
    message: settings?.unsupported_postal_message || 'Per questa zona non è prevista consegna.',
  };
  if (body.businessType !== 'shop' && body.hasFixedHours !== true) return {
    eligible: false,
    message: settings?.no_fixed_hours_message || 'Senza orari di apertura non è prevista consegna.',
  };
  return { eligible: true, message: '' };
};

app.get('/api/b2b/delivery-settings', authenticate, adminOnly, async (_request, response) => {
  const { rows: [row] } = await pool.query('select * from b2b_delivery_settings where id=1');
  response.json({ settings: {
    allowedPostalCodes: row?.allowed_postal_codes || [],
    unsupportedPostalMessage: row?.unsupported_postal_message || '',
    noFixedHoursMessage: row?.no_fixed_hours_message || '',
    homeDeliveryRules: row?.home_delivery_rules || '',
  } });
});
app.put('/api/b2b/delivery-settings', authenticate, adminOnly, async (request, response) => {
  const codes = [...new Set((request.body.allowedPostalCodes || [])
    .map((code) => String(code).trim()).filter(Boolean))];
  const { rows: [row] } = await pool.query(
    `update b2b_delivery_settings set
       allowed_postal_codes=$1,unsupported_postal_message=$2,no_fixed_hours_message=$3,
       home_delivery_rules=$4,updated_by=$5,updated_at=now()
     where id=1 returning *`,
    [codes, String(request.body.unsupportedPostalMessage || '').trim(),
      String(request.body.noFixedHoursMessage || '').trim(), String(request.body.homeDeliveryRules || '').trim(), request.user.id],
  );
  response.json({ settings: {
    allowedPostalCodes: row.allowed_postal_codes,
    unsupportedPostalMessage: row.unsupported_postal_message,
    noFixedHoursMessage: row.no_fixed_hours_message,
    homeDeliveryRules: row.home_delivery_rules,
  } });
});
app.get('/api/b2b/clients', authenticate, adminOnly, async (request, response) => {
  const search = String(request.query.search || '').trim();
  const credentialSelect = `c.*, cr.username credential_username, cr.active credential_active,
    cr.must_change_password credential_must_change_password, cr.last_login_at credential_last_login_at`;
  const { rows } = search
    ? await pool.query(`select ${credentialSelect} from b2b_clients c
       left join b2b_client_credentials cr on cr.client_id=c.id
       where active and (
         lower(c.business_name) like lower($1) or lower(c.contact_surname) like lower($1)
         or lower(c.contact_first_name) like lower($1) or lower(c.tax_id) like lower($1)
       ) order by c.business_name limit 200`, [`%${search}%`])
    : await pool.query(`select ${credentialSelect} from b2b_clients c
       left join b2b_client_credentials cr on cr.client_id=c.id
       where c.active order by c.business_name limit 200`);
  response.json({ clients: rows.map(b2bClientResponse) });
});
const validateB2bClient = (body) => {
  const required = [
    ['businessName', 'Ragione sociale'], ['contactSurname', 'Cognome referente'],
    ['contactFirstName', 'Nome referente'], ['taxId', 'Partita IVA / codice fiscale'],
    ['address', 'Indirizzo'], ['locality', 'Località'], ['postalCode', 'CAP'],
  ];
  const missing = required.find(([field]) => !String(body[field] || '').trim());
  if (missing) throw new Error(`${missing[1]} obbligatorio.`);
  if (body.electronicInvoice && !String(body.uniqueCode || '').trim()) throw new Error('Codice univoco obbligatorio per la fattura elettronica.');
  if (!['shop', 'event_venue', 'wedding_planner', 'other'].includes(body.businessType)) throw new Error('Tipo attività non valido.');
};
app.post('/api/b2b/clients', authenticate, adminOnly, async (request, response) => {
  try {
    validateB2bClient(request.body);
    const eligibility = await deliveryEligibility(request.body);
    const { rows: [row] } = await pool.query(
      `insert into b2b_clients(
        business_name,contact_surname,contact_first_name,tax_id,address,locality,postal_code,
        whatsapp,email,electronic_invoice,unique_code,business_type,has_fixed_hours,
        opening_hours,delivery_message,delivery_eligible,created_by,updated_by
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$17)
      returning *`,
      [String(request.body.businessName).trim(), String(request.body.contactSurname).trim(),
        String(request.body.contactFirstName).trim(), String(request.body.taxId).trim().toUpperCase(),
        String(request.body.address).trim(), String(request.body.locality).trim(), String(request.body.postalCode).trim(),
        String(request.body.whatsapp || '').trim() || null, String(request.body.email || '').trim() || null,
        Boolean(request.body.electronicInvoice), request.body.electronicInvoice ? String(request.body.uniqueCode).trim() : null,
        request.body.businessType, request.body.hasFixedHours === null ? null : Boolean(request.body.hasFixedHours),
        JSON.stringify(request.body.openingHours || []), eligibility.message || null, eligibility.eligible, request.user.id],
    );
    response.status(201).json({ client: b2bClientResponse(row) });
  } catch (error) {
    response.status(400).json({ message: error.message });
  }
});
app.patch('/api/b2b/clients/:id', authenticate, adminOnly, async (request, response) => {
  try {
    validateB2bClient(request.body);
    const eligibility = await deliveryEligibility(request.body);
    const { rows: [row] } = await pool.query(
      `update b2b_clients set
        business_name=$2,contact_surname=$3,contact_first_name=$4,tax_id=$5,address=$6,locality=$7,postal_code=$8,
        whatsapp=$9,email=$10,electronic_invoice=$11,unique_code=$12,business_type=$13,has_fixed_hours=$14,
        opening_hours=$15,delivery_message=$16,delivery_eligible=$17,updated_by=$18,updated_at=now()
       where id=$1 returning *`,
      [request.params.id, String(request.body.businessName).trim(), String(request.body.contactSurname).trim(),
        String(request.body.contactFirstName).trim(), String(request.body.taxId).trim().toUpperCase(),
        String(request.body.address).trim(), String(request.body.locality).trim(), String(request.body.postalCode).trim(),
        String(request.body.whatsapp || '').trim() || null, String(request.body.email || '').trim() || null,
        Boolean(request.body.electronicInvoice), request.body.electronicInvoice ? String(request.body.uniqueCode).trim() : null,
        request.body.businessType, request.body.hasFixedHours === null ? null : Boolean(request.body.hasFixedHours),
        JSON.stringify(request.body.openingHours || []), eligibility.message || null, eligibility.eligible, request.user.id],
    );
    if (!row) return response.status(404).json({ message: 'Cliente B2B non trovato.' });
    response.json({ client: b2bClientResponse(row) });
  } catch (error) {
    response.status(400).json({ message: error.message });
  }
});
app.delete('/api/b2b/clients/:id', authenticate, adminOnly, async (request, response) => {
  const { rows: [row] } = await pool.query(
    'update b2b_clients set active=false,updated_by=$2,updated_at=now() where id=$1 returning id',
    [request.params.id, request.user.id],
  );
  if (!row) return response.status(404).json({ message: 'Cliente B2B non trovato.' });
  response.json({ clientId: row.id });
});
const generatedPassword = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((value) => alphabet[value % alphabet.length]).join('');
};
const usernameFromClient = async (businessName) => {
  const base = String(businessName || '').trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 64) || 'cliente';
  let candidate = base;
  let sequence = 1;
  while (true) {
    const { rows } = await pool.query('select id from b2b_client_credentials where username=$1 limit 1', [candidate]);
    if (!rows.length) return candidate;
    sequence += 1;
    candidate = `${base}.${sequence}`;
  }
};
app.post('/api/b2b/clients/:id/credentials', authenticate, adminOnly, async (request, response) => {
  const { rows: [client] } = await pool.query('select * from b2b_clients where id=$1 and active', [request.params.id]);
  if (!client) return response.status(404).json({ message: 'Cliente B2B non trovato.' });
  const { rows: [existing] } = await pool.query('select * from b2b_client_credentials where client_id=$1', [client.id]);
  const username = String(request.body.username || existing?.username || await usernameFromClient(client.business_name)).trim().toLowerCase();
  const password = String(request.body.password || generatedPassword());
  if (password.length < 8) return response.status(400).json({ message: 'La password deve contenere almeno 8 caratteri.' });
  const passwordHash = await bcrypt.hash(password, 12);
  const { rows: [credential] } = await pool.query(
    `insert into b2b_client_credentials(client_id,username,password_hash,active,must_change_password,created_by,updated_by)
     values ($1,$2,$3,true,true,$4,$4)
     on conflict (client_id) do update set
       username=excluded.username,password_hash=excluded.password_hash,active=true,
       must_change_password=true,updated_by=excluded.updated_by,updated_at=now()
     returning *`,
    [client.id, username, passwordHash, request.user.id],
  );
  response.json({
    credential: { username: credential.username, active: credential.active, mustChangePassword: credential.must_change_password },
    password,
  });
});
app.patch('/api/b2b/clients/:id/credentials', authenticate, adminOnly, async (request, response) => {
  const { rows: [credential] } = await pool.query(
    `update b2b_client_credentials set
       username=coalesce($2,username),active=coalesce($3,active),updated_by=$4,updated_at=now()
     where client_id=$1 returning *`,
    [request.params.id, String(request.body.username || '').trim().toLowerCase() || null,
      request.body.active ?? null, request.user.id],
  );
  if (!credential) return response.status(404).json({ message: 'Credenziali non ancora create.' });
  response.json({ credential: {
    username: credential.username,
    active: credential.active,
    mustChangePassword: credential.must_change_password,
  } });
});
app.get('/api/users', authenticate, adminOnly, async (_request, response) => {
  const { rows } = await pool.query('select * from users order by display_name');
  response.json({ users: rows.map(publicUser) });
});
app.post('/api/users', authenticate, adminOnly, async (request, response) => {
  const username = String(request.body.username || '').trim();
  const password = String(request.body.password || '');
  if (!/^[A-Za-z0-9._-]{2,32}$/.test(username)) return response.status(400).json({ message: 'Nome utente non valido.' });
  if (!password) return response.status(400).json({ message: 'Password obbligatoria.' });
  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const { rows: [user] } = await pool.query(
      'insert into users (username, display_name, password_hash, role, permissions, email, whatsapp, is_test, must_change_password) values ($1,$2,$3,$4,$5,$6,$7,$8,true) returning *',
      [username, String(request.body.displayName || username), passwordHash, request.body.role === 'admin' ? 'admin' : 'user', request.body.category === 'room_assistant'
        ? { ...(request.body.permissions || {}), category: 'room_assistant' }
        : (request.body.permissions || {}), request.body.isTest ? null : request.body.email || null, request.body.isTest ? null : request.body.whatsapp || null, Boolean(request.body.isTest)],
    );
    response.status(201).json({ user: publicUser(user) });
  } catch (error) {
    response.status(error.code === '23505' ? 409 : 500).json({ message: error.code === '23505' ? 'Nome utente già esistente.' : error.message });
  }
});
app.patch('/api/users/:id', authenticate, adminOnly, async (request, response) => {
  const { rows: [user] } = await pool.query(
    'update users set display_name=coalesce($2,display_name), role=coalesce($3,role), active=coalesce($4,active), permissions=coalesce($5,permissions), email=coalesce($6,email), whatsapp=coalesce($7,whatsapp), is_test=coalesce($8,is_test), updated_at=now() where id=$1 returning *',
    [request.params.id, request.body.display_name ?? null, ['admin', 'user'].includes(request.body.role) ? request.body.role : null, request.body.active ?? null, request.body.permissions ?? null, request.body.email ?? null, request.body.whatsapp ?? null, request.body.is_test ?? null],
  );
  response.json({ user: user ? publicUser(user) : null });
});

const catalogComponentTypes = new Set(['material', 'base_product', 'process', 'accessory', 'extra']);
const catalogUsageModes = new Set([
  'production_consumable',
  'purchased_customizable',
  'configuration_accessory',
  'service_operation',
  'commercial_extra',
]);
const catalogComponentResponse = (row) => ({
  id: row.id,
  code: row.code,
  componentType: row.component_type,
  name: row.name,
  category: row.category,
  usageMode: row.usage_mode,
  unit: row.unit,
  description: row.description || '',
  active: row.active,
  supportedMaterials: row.supported_material_ids || [],
  trackStock: row.track_stock,
  portioned: row.portioned,
  stockStep: Number(row.stock_step || 1),
  minimumStock: row.minimum_stock == null ? '' : Number(row.minimum_stock),
  warningStock: row.warning_stock == null ? '' : Number(row.warning_stock),
  internalCost: row.internal_cost == null ? '' : Number(row.internal_cost),
  packageCost: row.package_cost == null ? '' : Number(row.package_cost),
  packageContent: row.package_content == null ? '' : Number(row.package_content),
  images: Array.isArray(row.images) ? row.images : [],
  notes: row.notes || '',
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});
const validateCatalogComponent = (body) => {
  const code = String(body.code || '').trim().toUpperCase();
  const name = String(body.name || '').trim();
  const category = String(body.category || '').trim();
  const usageMode = String(body.usageMode || '');
  const unit = String(body.unit || '').trim();
  if (!catalogComponentTypes.has(body.componentType)) return { error: 'Tipo componente non valido.' };
  if (!code || !name || !category || !unit) return { error: 'Tipo, codice, nome, categoria e unità sono obbligatori.' };
  if (!catalogUsageModes.has(usageMode)) return { error: 'Modalità di utilizzo non valida.' };
  const stockStep = Number(body.stockStep || 1);
  if (!Number.isFinite(stockStep) || stockStep <= 0) return { error: 'Il passo di giacenza deve essere maggiore di zero.' };
  const minimumStock = body.minimumStock === '' || body.minimumStock == null ? null : Number(body.minimumStock);
  const warningStock = body.warningStock === '' || body.warningStock == null ? null : Number(body.warningStock);
  if (minimumStock != null && warningStock != null && minimumStock > warningStock) {
    return { error: 'La soglia di attenzione non può essere inferiore alla giacenza minima.' };
  }
  const images = Array.isArray(body.images) ? body.images : [];
  if (images.some((image) => !['image/jpeg', 'image/png', 'image/webp'].includes(image?.type)
    || !String(image?.data || '').startsWith('data:image/')
    || String(image?.data || '').length > 2_900_000)) {
    return { error: 'Una immagine non è valida oppure supera il limite di 2 MB.' };
  }
  const numberOrNull = (value) => value === '' || value == null ? null : Number(value);
  return {
    values: {
      code,
      name,
      componentType: body.componentType,
      category,
      usageMode,
      unit,
      description: String(body.description || '').trim(),
      active: body.active !== false,
      trackStock: Boolean(body.trackStock),
      portioned: Boolean(body.portioned),
      stockStep,
      minimumStock,
      warningStock,
      internalCost: numberOrNull(body.internalCost),
      packageCost: numberOrNull(body.packageCost),
      packageContent: numberOrNull(body.packageContent),
      images,
      notes: String(body.notes || '').trim(),
    },
  };
};

app.get('/api/catalog-components', authenticate, adminOnly, async (_request, response) => {
  const { rows } = await pool.query('select * from catalog_components order by updated_at desc, name');
  response.json({ components: rows.map(catalogComponentResponse) });
});
app.post('/api/catalog-components', authenticate, adminOnly, async (request, response) => {
  const validation = validateCatalogComponent(request.body);
  if (validation.error) return response.status(400).json({ message: validation.error });
  const v = validation.values;
  try {
    const { rows: [row] } = await pool.query(
      `insert into catalog_components
       (code,component_type,name,category,usage_mode,unit,description,active,track_stock,portioned,stock_step,minimum_stock,warning_stock,internal_cost,package_cost,package_content,images,notes,created_by,updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$19)
       returning *`,
      [v.code, v.componentType, v.name, v.category, v.usageMode, v.unit, v.description, v.active, v.trackStock, v.portioned, v.stockStep, v.minimumStock, v.warningStock, v.internalCost, v.packageCost, v.packageContent, JSON.stringify(v.images), v.notes, request.user.id],
    );
    response.status(201).json({ component: catalogComponentResponse(row) });
  } catch (error) {
    response.status(error.code === '23505' ? 409 : 400).json({ message: error.code === '23505' ? 'Esiste già un componente con questo codice.' : error.message });
  }
});
app.patch('/api/catalog-components/:id', authenticate, adminOnly, async (request, response) => {
  const validation = validateCatalogComponent(request.body);
  if (validation.error) return response.status(400).json({ message: validation.error });
  const v = validation.values;
  try {
    const { rows: [row] } = await pool.query(
      `update catalog_components set
       code=$2,component_type=$3,name=$4,category=$5,usage_mode=$6,unit=$7,description=$8,active=$9,
       track_stock=$10,portioned=$11,stock_step=$12,minimum_stock=$13,warning_stock=$14,internal_cost=$15,
       package_cost=$16,package_content=$17,images=$18,notes=$19,updated_by=$20,updated_at=now()
       where id=$1 returning *`,
      [request.params.id, v.code, v.componentType, v.name, v.category, v.usageMode, v.unit, v.description, v.active, v.trackStock, v.portioned, v.stockStep, v.minimumStock, v.warningStock, v.internalCost, v.packageCost, v.packageContent, JSON.stringify(v.images), v.notes, request.user.id],
    );
    if (!row) return response.status(404).json({ message: 'Componente non trovato.' });
    response.json({ component: catalogComponentResponse(row) });
  } catch (error) {
    response.status(error.code === '23505' ? 409 : 400).json({ message: error.code === '23505' ? 'Esiste già un componente con questo codice.' : error.message });
  }
});
app.delete('/api/catalog-components/:id', authenticate, adminOnly, async (request, response) => {
  const { rows: [row] } = await pool.query('delete from catalog_components where id=$1 returning id', [request.params.id]);
  if (!row) return response.status(404).json({ message: 'Componente non trovato.' });
  response.json({ componentId: row.id });
});

const machineStates = new Set(['available', 'maintenance', 'out_of_service', 'decommissioned', 'reserved', 'test']);
const machineResponse = (row) => ({
  id: row.id,
  code: row.code,
  name: row.name,
  categoryId: row.category_id,
  category: row.category_name,
  brand: row.brand || '',
  model: row.model || '',
  serialNumber: row.serial_number || '',
  purchaseDate: row.purchase_date || '',
  status: row.status,
  notes: row.notes || '',
  active: row.active,
  supportedMaterials: row.supported_material_ids || [],
  processes: row.processes || [],
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});
const machineCanRun = (status) => status === 'available';
const processAvailability = (processMachines) => {
  const usable = processMachines.filter((item) => item.active && machineCanRun(item.machine_status));
  return {
    available: usable.length > 0,
    usableMachineIds: usable.map((item) => item.machine_id),
    reason: usable.length > 0 ? null : 'Nessuna macchina compatibile disponibile.',
  };
};

app.get('/api/laboratory/machine-categories', authenticate, adminOnly, async (_request, response) => {
  const { rows } = await pool.query('select * from laboratory_machine_categories order by active desc,name');
  response.json({ categories: rows.map((row) => ({ id: row.id, name: row.name, active: row.active })) });
});
app.post('/api/laboratory/machine-categories', authenticate, adminOnly, async (request, response) => {
  const name = String(request.body.name || '').trim();
  if (!name) return response.status(400).json({ message: 'Nome categoria obbligatorio.' });
  try {
    const { rows: [row] } = await pool.query(
      'insert into laboratory_machine_categories(name) values ($1) returning *',
      [name],
    );
    response.status(201).json({ category: { id: row.id, name: row.name, active: row.active } });
  } catch (error) {
    response.status(error.code === '23505' ? 409 : 400).json({ message: error.code === '23505' ? 'Categoria già esistente.' : error.message });
  }
});
app.patch('/api/laboratory/machine-categories/:id', authenticate, adminOnly, async (request, response) => {
  const { rows: [row] } = await pool.query(
    'update laboratory_machine_categories set name=coalesce($2,name),active=coalesce($3,active) where id=$1 returning *',
    [request.params.id, String(request.body.name || '').trim() || null, request.body.active ?? null],
  );
  if (!row) return response.status(404).json({ message: 'Categoria non trovata.' });
  response.json({ category: { id: row.id, name: row.name, active: row.active } });
});

app.get('/api/laboratory/machines', authenticate, adminOnly, async (_request, response) => {
  const { rows } = await pool.query(`
    select m.*,c.name as category_name,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'id',pm.id,'processId',p.id,'processName',p.name,'processCode',p.code,
          'priority',pm.priority,'preferred',pm.preferred,'active',pm.active
        ) order by pm.preferred desc,pm.priority,p.name)
        from laboratory_process_machines pm
        join catalog_components p on p.id=pm.process_id and p.component_type='process'
        where pm.machine_id=m.id
      ),'[]'::jsonb) as processes
    from laboratory_machines m
    join laboratory_machine_categories c on c.id=m.category_id
    order by m.active desc,m.name
  `);
  response.json({ machines: rows.map(machineResponse) });
});
app.post('/api/laboratory/machines', authenticate, adminOnly, async (request, response) => {
  const code = String(request.body.code || '').trim().toUpperCase();
  const name = String(request.body.name || '').trim();
  const status = String(request.body.status || 'available');
  if (!code || !name || !request.body.categoryId) return response.status(400).json({ message: 'Codice, nome e categoria sono obbligatori.' });
  if (!machineStates.has(status)) return response.status(400).json({ message: 'Stato macchinario non valido.' });
  try {
    const { rows: [row] } = await pool.query(
      `insert into laboratory_machines
       (code,name,category_id,brand,model,serial_number,purchase_date,status,notes,supported_material_ids,created_by,updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11) returning *`,
      [code, name, request.body.categoryId, request.body.brand || null, request.body.model || null,
        request.body.serialNumber || null, request.body.purchaseDate || null, status,
        String(request.body.notes || '').trim(), JSON.stringify(request.body.supportedMaterials || []), request.user.id],
    );
    const { rows: [category] } = await pool.query('select name from laboratory_machine_categories where id=$1', [row.category_id]);
    response.status(201).json({ machine: machineResponse({ ...row, category_name: category?.name, processes: [] }) });
  } catch (error) {
    response.status(error.code === '23505' ? 409 : 400).json({ message: error.code === '23505' ? 'Esiste già un macchinario con questo codice.' : error.message });
  }
});
app.patch('/api/laboratory/machines/:id', authenticate, adminOnly, async (request, response) => {
  const status = String(request.body.status || 'available');
  if (!machineStates.has(status)) return response.status(400).json({ message: 'Stato macchinario non valido.' });
  try {
    const { rows: [row] } = await pool.query(
      `update laboratory_machines set
       code=$2,name=$3,category_id=$4,brand=$5,model=$6,serial_number=$7,purchase_date=$8,
       status=$9,notes=$10,supported_material_ids=$11,active=$12,updated_by=$13,updated_at=now()
       where id=$1 returning *`,
      [request.params.id, String(request.body.code || '').trim().toUpperCase(), String(request.body.name || '').trim(),
        request.body.categoryId, request.body.brand || null, request.body.model || null,
        request.body.serialNumber || null, request.body.purchaseDate || null, status,
        String(request.body.notes || '').trim(), JSON.stringify(request.body.supportedMaterials || []),
        request.body.active !== false, request.user.id],
    );
    if (!row) return response.status(404).json({ message: 'Macchinario non trovato.' });
    const { rows: [complete] } = await pool.query(`
      select m.*,c.name category_name from laboratory_machines m
      join laboratory_machine_categories c on c.id=m.category_id where m.id=$1
    `, [row.id]);
    response.json({ machine: machineResponse({ ...complete, processes: [] }) });
  } catch (error) {
    response.status(error.code === '23505' ? 409 : 400).json({ message: error.code === '23505' ? 'Esiste già un macchinario con questo codice.' : error.message });
  }
});

app.get('/api/laboratory/processes', authenticate, adminOnly, async (_request, response) => {
  const { rows } = await pool.query(
    "select id,code,name,description,active from catalog_components where component_type='process' order by active desc,name",
  );
  response.json({ processes: rows });
});
app.post('/api/laboratory/processes', authenticate, adminOnly, async (request, response) => {
  const name = String(request.body.name || '').trim();
  if (!name) return response.status(400).json({ message: 'Nome lavorazione obbligatorio.' });
  const existing = await pool.query(
    "select id,code,name from catalog_components where component_type='process' and lower(name)=lower($1) limit 1",
    [name],
  );
  if (existing.rows[0]) return response.json({ process: existing.rows[0], existing: true });
  const code = `LAV-${name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)}-${String(Date.now()).slice(-4)}`;
  const { rows: [row] } = await pool.query(
    `insert into catalog_components(code,component_type,name,category,usage_mode,unit,description,active,track_stock,created_by,updated_by)
     values ($1,'process',$2,'Lavorazioni','service_operation','servizio',$3,true,false,$4,$4)
     returning id,code,name,description,active`,
    [code, name, String(request.body.description || '').trim() || null, request.user.id],
  );
  response.status(201).json({ process: row });
});
app.get('/api/laboratory/materials', authenticate, adminOnly, async (_request, response) => {
  const { rows } = await pool.query(
    "select id,code,name,description,active from catalog_components where component_type='material' order by active desc,name",
  );
  response.json({ materials: rows });
});
app.post('/api/laboratory/materials', authenticate, adminOnly, async (request, response) => {
  const name = String(request.body.name || '').trim();
  if (!name) return response.status(400).json({ message: 'Nome materiale obbligatorio.' });
  const existing = await pool.query(
    "select id,code,name,active from catalog_components where component_type='material' and lower(name)=lower($1) limit 1",
    [name],
  );
  if (existing.rows[0]) return response.json({ material: existing.rows[0], existing: true });
  const code = `MAT-${name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)}-${String(Date.now()).slice(-4)}`;
  const { rows: [row] } = await pool.query(
    `insert into catalog_components(code,component_type,name,category,usage_mode,unit,description,active,track_stock,created_by,updated_by)
     values ($1,'material',$2,'Materiali','production_consumable','pz',$3,true,false,$4,$4)
     returning id,code,name,description,active`,
    [code, name, String(request.body.description || '').trim() || null, request.user.id],
  );
  response.status(201).json({ material: row });
});
app.patch('/api/laboratory/resources/:id', authenticate, adminOnly, async (request, response) => {
  const { rows: [row] } = await pool.query(
    `update catalog_components set
       code=coalesce($2,code),name=coalesce($3,name),description=$4,active=coalesce($5,active),updated_by=$6,updated_at=now()
     where id=$1 and component_type in ('process','material')
     returning id,code,name,description,component_type,active`,
    [request.params.id, String(request.body.code || '').trim().toUpperCase() || null,
      String(request.body.name || '').trim() || null, request.body.description === undefined ? null : String(request.body.description || '').trim(),
      request.body.active ?? null, request.user.id],
  );
  if (!row) return response.status(404).json({ message: 'Voce non trovata.' });
  response.json({ resource: row });
});
app.delete('/api/laboratory/resources/:id', authenticate, adminOnly, async (request, response) => {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: [usage] } = await client.query(
      `select
         (select count(*)::int from laboratory_process_machines where process_id=$1) process_links,
         (select count(*)::int from configurable_product_rule_processes where process_id=$1) product_links,
         (select count(*)::int from configurable_product_cost_components where component_id=$1) cost_links,
         (select count(*)::int from laboratory_machines where supported_material_ids ? $1::text) machine_material_links`,
      [request.params.id],
    );
    const used = Object.values(usage || {}).some((value) => Number(value) > 0);
    if (used) {
      await client.query('rollback');
      return response.status(409).json({ message: 'Impossibile eliminare: lavorazione o materiale ancora collegato a macchinari, prodotti o configurazioni. Disattivalo invece.' });
    }
    const { rows: [row] } = await client.query(
      "delete from catalog_components where id=$1 and component_type in ('process','material') returning id,name,component_type",
      [request.params.id],
    );
    await client.query('commit');
    if (!row) return response.status(404).json({ message: 'Voce non trovata.' });
    response.json({ resourceId: row.id, componentType: row.component_type, name: row.name });
  } catch (error) {
    await client.query('rollback');
    response.status(400).json({ message: error.message });
  } finally {
    client.release();
  }
});
app.put('/api/laboratory/processes/:processId/machines', authenticate, adminOnly, async (request, response) => {
  const processId = request.params.processId;
  const assignments = Array.isArray(request.body.assignments) ? request.body.assignments : null;
  if (!assignments) return response.status(400).json({ message: 'Elenco macchine non valido.' });
  const { rows: [process] } = await pool.query(
    "select id from catalog_components where id=$1 and component_type='process'",
    [processId],
  );
  if (!process) return response.status(404).json({ message: 'Lavorazione non trovata.' });
  const preferredCount = assignments.filter((item) => item.preferred && item.active !== false).length;
  if (preferredCount > 1) return response.status(400).json({ message: 'È consentita una sola macchina preferita.' });
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('delete from laboratory_process_machines where process_id=$1', [processId]);
    for (const assignment of assignments) {
      await client.query(
        `insert into laboratory_process_machines(process_id,machine_id,priority,preferred,active)
         values ($1,$2,$3,$4,$5)`,
        [processId, assignment.machineId, Math.max(0, Number(assignment.priority || 0)), Boolean(assignment.preferred), assignment.active !== false],
      );
    }
    await client.query('commit');
    response.json({ processId, assignments: assignments.length });
  } catch (error) {
    await client.query('rollback');
    response.status(400).json({ message: error.message });
  } finally {
    client.release();
  }
});
app.put('/api/laboratory/machines/:machineId/processes', authenticate, adminOnly, async (request, response) => {
  const assignments = Array.isArray(request.body.assignments) ? request.body.assignments : null;
  if (!assignments) return response.status(400).json({ message: 'Elenco lavorazioni non valido.' });
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('delete from laboratory_process_machines where machine_id=$1', [request.params.machineId]);
    for (const assignment of assignments) {
      const preferredConflict = await client.query(
        `select id from laboratory_process_machines
         where process_id=$1 and machine_id<>$2 and preferred and active`,
        [assignment.processId, request.params.machineId],
      );
      const preferred = Boolean(assignment.preferred);
      if (preferred && preferredConflict.rows.length) {
        await client.query(
          'update laboratory_process_machines set preferred=false where process_id=$1 and machine_id<>$2',
          [assignment.processId, request.params.machineId],
        );
      }
      await client.query(
        `insert into laboratory_process_machines(process_id,machine_id,priority,preferred,active)
         values ($1,$2,$3,$4,true)
         on conflict (process_id,machine_id) do update
         set priority=excluded.priority,preferred=excluded.preferred,active=true`,
        [assignment.processId, request.params.machineId, Math.max(0, Number(assignment.priority || 0)), preferred],
      );
    }
    await client.query('commit');
    response.json({ machineId: request.params.machineId, assignments: assignments.length });
  } catch (error) {
    await client.query('rollback');
    response.status(400).json({ message: error.message });
  } finally {
    client.release();
  }
});
app.get('/api/laboratory/processes/:processId/availability', authenticate, adminOnly, async (request, response) => {
  const { rows } = await pool.query(`
    select pm.machine_id,pm.priority,pm.preferred,pm.active,m.status as machine_status,
      m.code,m.name
    from laboratory_process_machines pm
    join laboratory_machines m on m.id=pm.machine_id
    where pm.process_id=$1 and m.active
    order by pm.preferred desc,pm.priority,m.name
  `, [request.params.processId]);
  response.json({ availability: processAvailability(rows), machines: rows.map((row) => ({
    machineId: row.machine_id,
    code: row.code,
    name: row.name,
    status: row.machine_status,
    priority: row.priority,
    preferred: row.preferred,
    usable: row.active && machineCanRun(row.machine_status),
  })) });
});

app.get('/api/laboratory/machines/:id/maintenances', authenticate, adminOnly, async (request, response) => {
  const { rows } = await pool.query('select * from laboratory_machine_maintenances where machine_id=$1 order by coalesce(planned_start,created_at) desc', [request.params.id]);
  response.json({ maintenances: rows });
});
app.post('/api/laboratory/machines/:id/maintenances', authenticate, adminOnly, async (request, response) => {
  if (!['scheduled', 'extraordinary'].includes(request.body.maintenanceType)) return response.status(400).json({ message: 'Tipo manutenzione non valido.' });
  if (!String(request.body.title || '').trim()) return response.status(400).json({ message: 'Titolo manutenzione obbligatorio.' });
  try {
    const { rows: [row] } = await pool.query(
      `insert into laboratory_machine_maintenances
       (machine_id,maintenance_type,title,notes,planned_start,planned_end,status,created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
      [request.params.id, request.body.maintenanceType, String(request.body.title).trim(),
        request.body.notes || null, request.body.plannedStart || null, request.body.plannedEnd || null,
        request.body.status || 'planned', request.user.id],
    );
    response.status(201).json({ maintenance: row });
  } catch (error) {
    response.status(400).json({ message: error.message });
  }
});

const familyOptionLabels = (rows, type) => rows
  .filter((row) => row.option_type === type && row.active)
  .sort((a, b) => a.sort_order - b.sort_order)
  .map((row) => row.label);

const loadConfigurableFamily = async (db, id) => {
  const { rows: [family] } = await db.query('select * from configurable_product_families where id=$1', [id]);
  if (!family) return null;
  const [{ rows: options }, { rows: compatibilities }, { rows: personalizations }, { rows: rules }, { rows: costComponents }, { rows: optionDependencies }, { rows: catalogOffers }, { rows: extras }] = await Promise.all([
    db.query('select * from configurable_product_family_options where family_id=$1 order by sort_order,label', [id]),
    db.query(`select m.label material,t.label technique,c.compatible
              from configurable_product_compatibilities c
              join configurable_product_family_options m on m.id=c.material_option_id
              join configurable_product_family_options t on t.id=c.technique_option_id
              where c.family_id=$1`, [id]),
    db.query('select * from configurable_product_personalizations where family_id=$1 order by sort_order,label', [id]),
    db.query('select * from configurable_product_rules where family_id=$1 order by priority,created_at', [id]),
    db.query('select * from configurable_product_cost_components where family_id=$1 order by sort_order,label', [id]),
    db.query(`select p.label parent_name,o.label option_name
              from configurable_product_option_dependencies d
              join configurable_product_family_options p on p.id=d.parent_option_id
              join configurable_product_family_options o on o.id=d.option_id
              where d.family_id=$1`, [id]),
    db.query(`select * from configurable_catalog_offers
              where family_id=$1 and active
                and (valid_from is null or valid_from<=current_date)
                and (valid_to is null or valid_to>=current_date)
              order by created_at`, [id]),
    db.query('select * from configurable_product_extras where family_id=$1 and active order by sort_order,label', [id]),
  ]);
  const ruleIds = rules.map((rule) => rule.id);
  const { rows: ruleProcesses } = ruleIds.length
    ? await db.query('select * from configurable_product_rule_processes where rule_id=any($1) order by sequence', [ruleIds])
    : { rows: [] };
  const offerIds = catalogOffers.map((offer) => offer.id);
  const [{ rows: priceTiers }, { rows: deliveryTiers }] = offerIds.length
    ? await Promise.all([
        db.query('select * from configurable_catalog_price_tiers where offer_id=any($1) order by sort_order,minimum_quantity', [offerIds]),
        db.query('select * from configurable_catalog_delivery_tiers where offer_id=any($1) order by sort_order,minimum_quantity', [offerIds]),
      ])
    : [{ rows: [] }, { rows: [] }];
  const materialNames = familyOptionLabels(options, 'material');
  const techniqueNames = familyOptionLabels(options, 'technique');
  const compatibility = Object.fromEntries(materialNames.map((material) => [
    material,
    Object.fromEntries(techniqueNames.map((technique) => [
      technique,
      Boolean(compatibilities.find((item) => item.material === material && item.technique === technique)?.compatible),
    ])),
  ]));
  return {
    id: family.id,
    name: family.name,
    productType: family.product_type,
    code: family.code || '',
    description: family.description || '',
    active: family.active,
    category: family.category || '',
    categoryId: family.category_id,
    configurationParameters: Array.isArray(family.configuration_parameters) ? family.configuration_parameters : [],
    configurationDefaults: family.configuration_defaults || {},
    feasibilityRules: family.feasibility_rules || {},
    images: Array.isArray(family.images) ? family.images : [],
    version: Number(family.version || 1),
    shapes: familyOptionLabels(options, 'shape'),
    materials: materialNames,
    finishes: familyOptionLabels(options, 'finish'),
    techniques: techniqueNames,
    compatibility,
    defaultShape: options.find((item) => item.option_type === 'shape' && item.default_option)?.label || '',
    defaultMaterial: options.find((item) => item.option_type === 'material' && item.default_option)?.label || '',
    defaultTechnique: options.find((item) => item.option_type === 'technique' && item.default_option)?.label || '',
    materialFinishes: Object.fromEntries(materialNames.map((material) => [
      material,
      options
        .filter((item) => item.option_type === 'finish'
          && optionDependencies.some((dependency) => dependency.parent_name === material && dependency.option_name === item.label))
        .map((item) => item.label),
    ])),
    personalizations: personalizations.map((item) => ({
      id: item.id,
      code: item.code,
      label: item.label,
      fieldType: item.field_type,
      required: item.required,
      maxLength: item.max_length,
      allowedExtensions: item.allowed_extensions,
      maxFileBytes: item.max_file_bytes,
      customerVisible: item.customer_visible,
      laboratoryVisible: item.laboratory_visible,
      options: item.options,
      active: item.active,
    })),
    productionRules: rules.map((rule) => ({
      id: rule.id,
      name: rule.name || `${rule.material_label} · ${rule.technique_label}`,
      product: family.name,
      shape: rule.shape_label || '',
      material: rule.material_label,
      finish: rule.finish_label || '',
      technique: rule.technique_label,
      processes: ruleProcesses.filter((item) => item.rule_id === rule.id).map((item) => ({
        id: item.id,
        processId: item.process_id,
        name: item.process_name,
        required: item.required,
        setupMinutes: Number(item.setup_minutes),
        unitMinutes: Number(item.unit_minutes),
        minimumMinutes: Number(item.minimum_minutes),
        setupCost: Number(item.setup_cost),
        unitCost: Number(item.unit_cost),
        machineHourCost: Number(item.machine_hour_cost),
        materials: Array.isArray(item.material_labels) ? item.material_labels : [],
        techniques: Array.isArray(item.technique_labels) ? item.technique_labels : [],
        recommendationNote: item.recommendation_note || '',
      })),
    })),
    costComponents: costComponents.map((item) => ({
      id: item.id,
      componentType: item.component_type,
      componentId: item.component_id,
      label: item.label,
      unit: item.unit,
      quantityPerProduct: Number(item.quantity_per_product),
      unitCost: Number(item.unit_cost),
      available: item.available,
    })),
    extras: extras.map((item) => ({
      id: item.id,
      code: item.code,
      label: item.label,
      componentId: item.component_id,
      required: item.required,
      salePrice: Number(item.sale_price),
      quantityBased: item.quantity_based,
    })),
    catalogOffers: catalogOffers.map((offer) => ({
      id: offer.id,
      shape: offer.shape_label || '',
      material: offer.material_label,
      finish: offer.finish_label || '',
      technique: offer.technique_label,
      selectedParameters: offer.selected_parameters || {},
      configurationImage: offer.configuration_image,
      minimumQuantity: Number(offer.minimum_quantity),
      maximumQuantity: offer.maximum_quantity == null ? null : Number(offer.maximum_quantity),
      quantityMultiple: Number(offer.quantity_multiple),
      standardWorkingDays: Number(offer.standard_working_days),
      urgentAvailable: offer.urgent_available,
      urgentWorkingDays: offer.urgent_working_days == null ? null : Number(offer.urgent_working_days),
      urgentSurchargeType: offer.urgent_surcharge_type || 'percentage',
      urgentSurchargeValue: Number(offer.urgent_surcharge_value),
      priceTiers: priceTiers.filter((tier) => tier.offer_id === offer.id).map((tier) => ({
        minimumQuantity: Number(tier.minimum_quantity),
        maximumQuantity: tier.maximum_quantity == null ? null : Number(tier.maximum_quantity),
        unitPrice: Number(tier.unit_price),
      })),
      deliveryTiers: deliveryTiers.filter((tier) => tier.offer_id === offer.id).map((tier) => ({
        minimumQuantity: Number(tier.minimum_quantity),
        maximumQuantity: tier.maximum_quantity == null ? null : Number(tier.maximum_quantity),
        workingDays: Number(tier.working_days),
      })),
    })),
    createdAt: family.created_at,
    updatedAt: family.updated_at,
  };
};

const resolveProductConfigurationSnapshot = async (line) => {
  const family = await loadConfigurableFamily(pool, line.familyId);
  if (!family) throw new Error('Famiglia prodotto non trovata.');
  const material = String(line.material || '');
  const technique = String(line.technique || '');
  const shape = String(line.shape || '');
  const finish = String(line.finish || '');
  const quantity = Number(line.quantity || 0);
  const selectedParameters = Object.fromEntries((family.configurationParameters || []).map((parameter) => [
    parameter.code,
    String(line.selectedParameters?.[parameter.code] || ''),
  ]));
  for (const parameter of family.configurationParameters || []) {
    if (!parameter.values?.includes(selectedParameters[parameter.code])) {
      throw new Error(`Seleziona un valore valido per ${parameter.label}.`);
    }
  }
  if (family.productType === 'CONFIGURABLE' && !family.shapes.includes(shape)) throw new Error('Forma non valida per la famiglia selezionata.');
  if (family.productType === 'CONFIGURABLE' && !family.materials.includes(material)) throw new Error('Materiale non valido per la famiglia selezionata.');
  if (family.productType === 'CONFIGURABLE' && !family.techniques.includes(technique)) throw new Error('Tecnica non valida per la famiglia selezionata.');
  if (family.productType === 'CONFIGURABLE' && !family.compatibility?.[material]?.[technique]) throw new Error(`${material} non è compatibile con ${technique}.`);
  if (family.productType === 'CONFIGURABLE' && finish && family.materialFinishes?.[material]?.length && !family.materialFinishes[material].includes(finish)) {
    throw new Error(`${finish} non è disponibile per ${material}.`);
  }
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('La quantità riga deve essere maggiore di zero.');
  let availabilityStatus = 'available';
  const availabilityReasons = [];
  const feasibilityChecks = [];
  if (family.productType === 'CONFIGURABLE') {
    const materialMachineIds = family.feasibilityRules?.[`materiale:${material}`] || [];
    const { rows: materialMachines } = materialMachineIds.length
      ? await pool.query('select id,name,status from laboratory_machines where active and id=any($1) order by name', [materialMachineIds])
      : { rows: [] };
    feasibilityChecks.push({
      requirement: `materiale:${material}`,
      machines: materialMachines.map((machine) => ({ id: machine.id, name: machine.name, status: machine.status })),
    });
    const processMachineIds = family.feasibilityRules?.[`lavorazione:${technique}`] || [];
    const { rows: techniqueMachines } = processMachineIds.length
      ? await pool.query('select id,name,status from laboratory_machines where active and id=any($1) order by name', [processMachineIds])
      : { rows: [] };
    feasibilityChecks.push({
      requirement: `lavorazione:${technique}`,
      machines: techniqueMachines,
    });
  }
  for (const check of feasibilityChecks) {
    const available = check.machines.some((machine) => machine.status === 'available');
    if (!available) {
      availabilityStatus = 'unavailable';
      availabilityReasons.push(`${check.requirement}: nessuna macchina alternativa disponibile.`);
    } else if (check.machines.some((machine) => machine.status !== 'available') && availabilityStatus === 'available') {
      availabilityStatus = 'limited';
    }
  }
  const feasibility = configurationFeasibility(feasibilityChecks);
  const matchingRules = family.productionRules.filter((rule) =>
    family.productType === 'STANDARD'
      ? !rule.shape && !rule.material && !rule.finish && !rule.technique
      : (!rule.shape || rule.shape === shape)
        && (!rule.material || rule.material === material)
        && (!rule.finish || rule.finish === finish)
        && (!rule.technique || rule.technique === technique),
  );
  const rule = matchingRules.sort((a, b) => {
    const score = (item) => (item.shape === shape ? 1 : 0) + (item.finish === finish ? 1 : 0);
    return score(b) - score(a);
  })[0];
  if (family.productType === 'CONFIGURABLE' && family.productionRules.length && !rule) {
    throw new Error('Nessuna regola produttiva corrisponde alla configurazione.');
  }
  const processes = [];
  const ruleProcesses = rule?.processes || [];
  for (const savedProcess of ruleProcesses) {
    if (savedProcess.materials?.length && !savedProcess.materials.includes(material)) continue;
    if (savedProcess.techniques?.length && !savedProcess.techniques.includes(technique)) continue;
    const { rows: machines } = savedProcess.processId ? await pool.query(`
      with selected_material as (
        select id from catalog_components
        where component_type='material' and lower(name)=lower($2)
        limit 1
      )
      select m.id,m.code,m.name,m.status,pm.priority,pm.preferred
      from laboratory_process_machines pm
      join laboratory_machines m on m.id=pm.machine_id
      left join selected_material sm on true
      where pm.process_id=$1 and pm.active and m.active
        and (jsonb_array_length(coalesce(m.supported_material_ids,'[]'::jsonb))=0
          or sm.id is null
          or m.supported_material_ids ? sm.id::text)
      order by pm.preferred desc,pm.priority,m.name
    `, [savedProcess.processId, material]) : { rows: [] };
    const machineAvailability = processMachineAvailability(machines, savedProcess.required);
    const usable = machineAvailability.usable;
    if (machineAvailability.status === 'unavailable') {
      availabilityStatus = 'unavailable';
      availabilityReasons.push(`${savedProcess.name}: nessuna macchina disponibile.`);
    } else if (machineAvailability.status === 'limited' && !availabilityReasons.includes(`${savedProcess.name}: alternative disponibili limitate.`)) {
      if (availabilityStatus === 'available') availabilityStatus = 'limited';
      availabilityReasons.push(`${savedProcess.name}: alternative disponibili limitate.`);
    }
    const minutes = Math.max(
      Number(savedProcess.minimumMinutes || 0),
      Number(savedProcess.setupMinutes || 0) + Number(savedProcess.unitMinutes || 0) * quantity,
    );
    const machine = usable[0] || null;
    processes.push({
      processId: savedProcess.processId,
      name: savedProcess.name,
      required: savedProcess.required,
      sequence: processes.length,
      setupMinutes: Number(savedProcess.setupMinutes || 0),
      unitMinutes: Number(savedProcess.unitMinutes || 0),
      minimumMinutes: Number(savedProcess.minimumMinutes || 0),
      totalMinutes: minutes,
      setupCost: Number(savedProcess.setupCost || 0),
      unitCost: Number(savedProcess.unitCost || 0),
      machineHourCost: Number(savedProcess.machineHourCost || 0),
      machine: machine ? {
        id: machine.id,
        code: machine.code,
        name: machine.name,
        status: machine.status,
        preferred: machine.preferred,
        priority: machine.priority,
      } : null,
      machines: machines.map((item) => ({ id: item.id, code: item.code, name: item.name, status: item.status, preferred: item.preferred, priority: item.priority })),
      cost: Number(savedProcess.setupCost || 0) + Number(savedProcess.unitCost || 0) * quantity
        + Number(savedProcess.machineHourCost || 0) * minutes / 60,
    });
  }
  const selectedExtraCodes = [...new Set((Array.isArray(line.selectedExtraCodes) ? line.selectedExtraCodes : [])
    .map((code) => String(code || '').trim()).filter(Boolean))];
  const selectedExtras = family.extras.filter((extra) => selectedExtraCodes.includes(extra.code));
  for (const extra of family.extras.filter((item) => item.required)) {
    if (!selectedExtraCodes.includes(extra.code)) throw new Error(`Extra obbligatorio mancante: ${extra.label}.`);
  }
  if (selectedExtraCodes.length !== selectedExtras.length) throw new Error('Uno o più extra selezionati non sono validi.');
  const applicableComponents = (family.costComponents || []).filter((item) =>
    (item.componentType === 'accessory' && family.productType === 'CONFIGURABLE')
      || (item.componentType === 'extra' && selectedExtras.some((extra) => extra.label === item.label || extra.componentId === item.componentId))
      || (item.componentType === 'material' && item.label === material),
  );
  if (applicableComponents.some((item) => !item.available) && availabilityStatus === 'available') {
    availabilityStatus = 'unavailable';
    availabilityReasons.push('Materiali o componenti obbligatori non disponibili.');
  }
  const materialComponents = applicableComponents.filter((item) => item.componentType === 'material');
  const accessoryComponents = applicableComponents.filter((item) => item.componentType === 'accessory');
  const extraComponents = applicableComponents.filter((item) => item.componentType === 'extra');
  const componentCost = (items) => items.reduce((sum, item) =>
    sum + Number(item.quantityPerProduct || 0) * Number(item.unitCost || 0) * quantity, 0);
  const materialCost = componentCost(materialComponents);
  const accessoryCost = componentCost(accessoryComponents);
  const extraCost = componentCost(extraComponents);
  const processCost = processes.reduce((sum, process) => sum + process.cost, 0);
  const internalCost = materialCost + accessoryCost + extraCost + processCost;
  const pricingMode = ['margin', 'markup', 'manual'].includes(line.pricingMode) ? line.pricingMode : 'markup';
  const pricingValue = Number(line.pricingValue || 0);
  let grossTotal;
  if (pricingMode === 'manual') grossTotal = Number(line.manualPrice || 0);
  else grossTotal = internalCost * (1 + pricingValue / 100);
  const discountType = ['percentage', 'fixed'].includes(line.discountType) ? line.discountType : 'none';
  const discountValue = Number(line.discountValue || 0);
  const lineDiscount = discountType === 'percentage'
    ? grossTotal * discountValue / 100
    : discountType === 'fixed' ? Math.min(grossTotal, discountValue) : 0;
  const lineTotal = Math.max(0, grossTotal - lineDiscount);
  const personalizationValues = Array.isArray(line.personalizations) ? line.personalizations : [];
  const personalizations = family.personalizations.map((field) => {
    const value = personalizationValues.find((item) => item.code === field.code);
    return { ...field, value: value?.value ?? null };
  });
  for (const field of personalizations) {
    if (field.required && (field.value == null || String(field.value).trim() === '')) {
      throw new Error(`Personalizzazione obbligatoria mancante: ${field.label}.`);
    }
  }
  const configurationParts = family.productType === 'CONFIGURABLE'
    ? [shape, material, finish || 'senza finitura', technique]
    : [];
  const parameterDescription = (family.configurationParameters || [])
    .map((parameter) => selectedParameters[parameter.code])
    .filter(Boolean);
  const description = [family.name, ...configurationParts, ...parameterDescription].join(' · ');
  return {
    familyId: family.id,
    familyCode: family.code,
    description,
    quantity,
    unitInternalCost: quantity ? internalCost / quantity : 0,
    internalCost,
    pricingMode,
    pricingValue,
    manualPrice: pricingMode === 'manual' ? grossTotal : null,
    discountType,
    discountValue,
    grossTotal,
    discountTotal: lineDiscount,
    lineTotal,
    estimatedMinutes: processes.reduce((sum, process) => sum + process.totalMinutes, 0),
    availabilityStatus,
    availabilityReason: availabilityReasons.join(' ') || (availabilityStatus === 'limited' ? 'Disponibile con limitazioni.' : 'Configurazione realizzabile.'),
    snapshot: {
      family: { id: family.id, code: family.code, name: family.name, productType: family.productType, version: family.version, images: family.images || [] },
      configuration: { shape, material, finish, technique, quantity, selectedParameters, selectedExtras: selectedExtras.map((extra) => ({ ...extra })) },
      urgent: Boolean(line.urgent),
      personalizations,
      rule: rule ? { id: rule.id, name: rule.name } : null,
      processes,
      costs: {
        materials: materialComponents,
        materialCost,
        laborCost: processCost,
        accessories: accessoryComponents,
        accessoryCost,
        extras: extraComponents,
        extraCost,
        internalCost,
      },
      pricing: { mode: pricingMode, value: pricingValue, grossTotal, discountType, discountValue, discountTotal: lineDiscount, lineTotal },
      availability: { status: availabilityStatus, reason: availabilityReasons.join(' ') || 'Configurazione realizzabile.' },
      feasibility: {
        requirements: feasibilityChecks,
        feasible: feasibility.feasible,
        missing: feasibility.missing,
      },
      capturedAt: new Date().toISOString(),
    },
  };

};

const resolveCatalogOrderLine = async (line) => {
    const snapshot = await resolveProductConfigurationSnapshot(line);
    const family = await loadConfigurableFamily(pool, line.familyId);
    const offers = family?.catalogOffers || [];
    const matchingOffers = offers.filter((offer) =>
      family.productType === 'STANDARD'
        ? !offer.shape && !offer.material && !offer.finish && !offer.technique
        : (!offer.shape || offer.shape === String(line.shape || ''))
          && offer.material === String(line.material || '')
          && (!offer.finish || offer.finish === String(line.finish || ''))
          && offer.technique === String(line.technique || '')
          && (family.configurationParameters || []).every((parameter) =>
            !offer.selectedParameters?.[parameter.code]
              || offer.selectedParameters[parameter.code] === String(line.selectedParameters?.[parameter.code] || '')));
    const offer = matchingOffers.sort((a, b) =>
      Number(Boolean(b.shape)) + Number(Boolean(b.finish)) - Number(Boolean(a.shape)) - Number(Boolean(a.finish)))[0];
    if (!offer) throw new Error('Configurazione non pubblicata nel listino catalogo.');
    const commercials = resolveCatalogCommercials(offer, line.quantity, Boolean(line.urgent));
    const extrasTotal = snapshot.snapshot.configuration.selectedExtras.reduce(
      (sum, extra) => sum + Number(extra.salePrice || 0) * (extra.quantityBased ? commercials.quantity : 1), 0);
    const salePrice = commercials.salePrice + extrasTotal;
    return {
      ...snapshot,
      quantity: commercials.quantity,
      unitSalePrice: commercials.unitPrice,
      pricingMode: 'catalog',
      pricingValue: commercials.unitPrice,
      salePrice,
      extrasTotal,
      marginValue: salePrice - snapshot.internalCost,
      snapshot: {
        ...snapshot.snapshot,
        configuration: { ...snapshot.snapshot.configuration, urgent: commercials.urgent },
        configurationImage: offer.configurationImage || snapshot.snapshot.family.images?.[0] || null,
        catalogPricing: {
          offerId: offer.id,
          mode: 'catalog',
          priceTier: commercials.priceTier,
          unitPrice: commercials.unitPrice,
          baseTotal: commercials.baseTotal,
          urgentSurcharge: commercials.urgentSurcharge,
          salePrice,
          margin: salePrice - snapshot.internalCost,
        },
        catalogTiming: {
          offerId: offer.id,
          deliveryTier: commercials.deliveryTier,
          standardWorkingDays: commercials.standardWorkingDays,
          workingDays: commercials.workingDays,
          urgent: commercials.urgent,
        },
        materialsSimulation: {
          required: [...snapshot.snapshot.costs.materials, ...snapshot.snapshot.costs.accessories, ...snapshot.snapshot.costs.extras].map((material) => ({
            label: material.label,
            unit: material.unit,
            quantity: Number(material.quantityPerProduct || 0) * commercials.quantity,
          })),
          reservable: [...snapshot.snapshot.costs.materials, ...snapshot.snapshot.costs.accessories, ...snapshot.snapshot.costs.extras].filter((material) => material.available).map((material) => ({
            label: material.label,
            quantity: Number(material.quantityPerProduct || 0) * commercials.quantity,
          })),
          missing: [...snapshot.snapshot.costs.materials, ...snapshot.snapshot.costs.accessories, ...snapshot.snapshot.costs.extras].filter((material) => !material.available).map((material) => ({
            label: material.label,
            quantity: Number(material.quantityPerProduct || 0) * commercials.quantity,
          })),
          inventoryChanged: false,
        },
      },
    };
  };

  const catalogOrderResponse = async (row) => {
    const [{ rows: lines }, { rows: [dates] }] = await Promise.all([
      pool.query('select * from configurable_order_lines where order_id=$1 order by position', [row.id]),
      pool.query(`select to_char(date,'YYYY-MM-DD') date_text,
                         to_char(requested_date,'YYYY-MM-DD') requested_date_text,
                         to_char(expected_delivery_date,'YYYY-MM-DD') expected_delivery_date_text
                  from configurable_orders where id=$1`, [row.id]),
    ]);
    const processes = lines.length
      ? (await pool.query('select * from configurable_order_processes where order_line_id=any($1) order by sequence', [lines.map((line) => line.id)])).rows
      : [];
    return {
      id: row.id,
      number: row.number,
      date: dates?.date_text || sqlDate(row.date),
      customerName: row.customer_name,
      customerReference: row.customer_reference || '',
      priority: row.priority,
      requestedDate: dates?.requested_date_text || null,
      expectedDeliveryDate: dates?.expected_delivery_date_text || null,
      urgent: Boolean(row.urgent),
      status: row.status,
      internalNotes: row.internal_notes || '',
      customerNotes: row.customer_notes || '',
      internalTotal: Number(row.internal_total),
      saleTotal: Number(row.sale_total),
      marginTotal: Number(row.margin_total),
      estimatedMinutes: Number(row.estimated_minutes),
      availabilityStatus: row.availability_status,
      availabilityReason: row.availability_reason || '',
      snapshot: row.snapshot,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lines: lines.map((line) => ({
        id: line.id,
        position: line.position,
        familyId: line.family_id,
        description: line.description,
        quantity: Number(line.quantity),
        unitSalePrice: Number(line.unit_sale_price),
        urgent: Boolean(line.urgent),
        internalCost: Number(line.internal_cost),
        salePrice: Number(line.sale_price),
        marginValue: Number(line.margin_value),
        estimatedMinutes: Number(line.estimated_minutes),
        availabilityStatus: line.availability_status,
        availabilityReason: line.availability_reason || '',
        attachments: line.attachments || [],
        snapshot: line.snapshot,
        processes: processes.filter((process) => process.order_line_id === line.id).map((process) => ({
          id: process.id,
          processId: process.process_id,
          name: process.process_name,
          sequence: process.sequence,
          completed: process.completed,
          plannedDate: process.planned_date ? sqlDate(process.planned_date) : null,
          operatorName: process.operator_name,
          assignedMachineId: process.assigned_machine_id,
          snapshot: process.snapshot,
        })),
      })),
    };
  };

const saveConfigurableFamily = async (client, body, userId, existingId = null) => {
  const name = String(body.name || '').trim();
  if (!name) throw new Error('Nome famiglia obbligatorio.');
  const productType = body.productType === 'STANDARD' ? 'STANDARD' : 'CONFIGURABLE';
  let categoryId = /^[0-9a-f-]{36}$/i.test(String(body.categoryId || '')) ? body.categoryId : null;
  if (!categoryId && String(body.category || '').trim()) {
    const categorySlug = String(body.category).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 180);
    const { rows: [category] } = await client.query(
      `insert into product_categories(name,slug)
       values ($1,$2)
       on conflict (slug) where parent_id is null
       do update set active=true,updated_at=now()
       returning id`,
      [String(body.category).trim(), categorySlug || 'categoria'],
    );
    categoryId = category?.id || null;
  }
  let family;
  if (existingId) {
    ({ rows: [family] } = await client.query(
      `update configurable_product_families
       set name=$2,description=$3,active=$4,code=coalesce($5,code),updated_by=$6,updated_at=now()
       ,category=$7,images=$8,version=version+1,product_type=$9,category_id=$10,configuration_parameters=$11,configuration_defaults=$12,feasibility_rules=$13
       where id=$1 returning *`,
      [existingId, name, String(body.description || '').trim(), body.active !== false, body.code || null, userId,
        body.category || null, JSON.stringify(body.images || []), productType, categoryId,
        JSON.stringify(body.configurationParameters || []), JSON.stringify(body.configurationDefaults || {}),
        JSON.stringify(body.feasibilityRules || {})],
    ));
  } else {
    ({ rows: [family] } = await client.query(
      `insert into configurable_product_families(name,description,active,code,category,images,created_by,updated_by,product_type,category_id,configuration_parameters,configuration_defaults,feasibility_rules)
       values ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,$11,$12) returning *`,
      [name, String(body.description || '').trim(), body.active !== false, body.code || null,
        body.category || null, JSON.stringify(body.images || []), userId, productType, categoryId,
        JSON.stringify(body.configurationParameters || []), JSON.stringify(body.configurationDefaults || {}),
        JSON.stringify(body.feasibilityRules || {})],
    ));
  }
  if (!family) throw new Error('Famiglia non trovata.');
  const familyId = family.id;
  await client.query('delete from configurable_product_family_options where family_id=$1', [familyId]);
  const optionIds = {};
  for (const [optionType, labels] of Object.entries({
    shape: body.shapes || [],
    material: body.materials || [],
    finish: body.finishes || [],
    technique: body.techniques || [],
  })) {
    for (let index = 0; index < labels.length; index += 1) {
      const label = String(labels[index] || '').trim();
      if (!label) continue;
      const existingOption = optionIds[`${optionType}:${label}`];
      if (existingOption) continue;
      const { rows: [option] } = await client.query(
        `insert into configurable_product_family_options(family_id,option_type,label,sort_order,default_option,required_option,material_option_id)
         values ($1,$2,$3,$4,$5,$6,$7) returning id`,
        [familyId, optionType, label, index,
          label === body.defaultShape || label === body.defaultMaterial || label === body.defaultTechnique,
          optionType === 'shape' ? Boolean(body.shapeRequired) : optionType === 'material' ? Boolean(body.materialRequired) : false,
          null],
      );
      optionIds[`${optionType}:${label}`] = option.id;
    }
    for (const [material, finishLabels] of Object.entries(body.materialFinishes || {})) {
      const materialId = optionIds[`material:${material}`];
      for (const finish of finishLabels || []) {
        const finishId = optionIds[`finish:${finish}`];
        if (materialId && finishId) await client.query(
          `insert into configurable_product_option_dependencies(family_id,parent_option_id,option_id)
           values ($1,$2,$3) on conflict do nothing`,
          [familyId, materialId, finishId],
        );
      }
    }
  }
  for (const material of body.materials || []) {
    for (const technique of body.techniques || []) {
      const materialId = optionIds[`material:${material}`];
      const techniqueId = optionIds[`technique:${technique}`];
      if (materialId && techniqueId) await client.query(
        `insert into configurable_product_compatibilities(family_id,material_option_id,technique_option_id,compatible)
         values ($1,$2,$3,$4)`,
        [familyId, materialId, techniqueId, Boolean(body.compatibility?.[material]?.[technique])],
      );
    }
  }
  await client.query('delete from configurable_product_personalizations where family_id=$1', [familyId]);
  for (let index = 0; index < (body.personalizations || []).length; index += 1) {
    const field = body.personalizations[index];
    await client.query(
      `insert into configurable_product_personalizations
       (family_id,code,label,field_type,required,max_length,allowed_extensions,max_file_bytes,
        customer_visible,laboratory_visible,options,sort_order,active)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [familyId, String(field.code || `field-${index + 1}`), String(field.label || `Campo ${index + 1}`),
        field.fieldType || 'text', Boolean(field.required), field.maxLength ? Number(field.maxLength) : null,
        field.allowedExtensions || [], field.maxFileBytes ? Number(field.maxFileBytes) : null,
        field.customerVisible !== false, field.laboratoryVisible !== false, JSON.stringify(field.options || []), index,
        field.active !== false],
    );
  }
  await client.query('delete from configurable_product_cost_components where family_id=$1', [familyId]);
  for (let index = 0; index < (body.costComponents || []).length; index += 1) {
    const item = body.costComponents[index];
    await client.query(
      `insert into configurable_product_cost_components
       (family_id,component_type,component_id,label,unit,quantity_per_product,unit_cost,available,sort_order)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [familyId, item.componentType === 'accessory' || item.componentType === 'extra' ? item.componentType : 'material',
        /^[0-9a-f-]{36}$/i.test(String(item.componentId || '')) ? item.componentId : null,
        String(item.label || 'Componente costo'), item.unit || 'pz',
        Number(item.quantityPerProduct || 0), Number(item.unitCost || 0), item.available !== false, index],
    );
  }
  await client.query('delete from configurable_product_extras where family_id=$1', [familyId]);
  for (let index = 0; index < (body.extras || []).length; index += 1) {
    const extra = body.extras[index];
    await client.query(
        `insert into configurable_product_extras
         (family_id,code,label,component_id,required,active,sale_price,quantity_based,sort_order)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [familyId, String(extra.code || `extra-${index + 1}`).trim(),
          String(extra.label || `Extra ${index + 1}`).trim(),
          /^[0-9a-f-]{36}$/i.test(String(extra.componentId || '')) ? extra.componentId : null,
          Boolean(extra.required), extra.active !== false, Math.max(0, Number(extra.salePrice || 0)),
          Boolean(extra.quantityBased), index],
    );
  }
  await client.query('delete from configurable_catalog_offers where family_id=$1', [familyId]);
  for (const offer of body.catalogOffers || []) {
    validateCatalogOffer(offer);
    const { rows: [storedOffer] } = await client.query(
        `insert into configurable_catalog_offers
         (family_id,shape_label,material_label,finish_label,technique_label,selected_parameters,configuration_image,minimum_quantity,
          maximum_quantity,quantity_multiple,standard_working_days,urgent_available,urgent_working_days,
          urgent_surcharge_type,urgent_surcharge_value,valid_from,valid_to,active)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,true)
         returning id`,
        [familyId, productType === 'STANDARD' ? null : (offer.shape || null),
          productType === 'STANDARD' ? null : (offer.material || null),
          productType === 'STANDARD' ? null : (offer.finish || null),
          productType === 'STANDARD' ? null : (offer.technique || null),
          JSON.stringify(offer.selectedParameters || {}),
          offer.configurationImage ? JSON.stringify(offer.configurationImage) : null,
          Math.max(1, Number(offer.minimumQuantity || 1)),
          offer.maximumQuantity == null || offer.maximumQuantity === '' ? null : Number(offer.maximumQuantity),
          Math.max(1, Number(offer.quantityMultiple || 1)), Math.max(0, Number(offer.standardWorkingDays || 0)),
          Boolean(offer.urgentAvailable), offer.urgentAvailable ? Math.max(0, Number(offer.urgentWorkingDays || 0)) : null,
          offer.urgentAvailable ? (offer.urgentSurchargeType === 'per_piece' ? 'per_piece' : 'percentage') : null,
          Math.max(0, Number(offer.urgentSurchargeValue || 0)), offer.validFrom || null, offer.validTo || null],
    );
    for (let tierIndex = 0; tierIndex < offer.priceTiers.length; tierIndex += 1) {
        const tier = offer.priceTiers[tierIndex];
        await client.query(
          `insert into configurable_catalog_price_tiers
           (offer_id,minimum_quantity,maximum_quantity,unit_price,sort_order)
           values ($1,$2,$3,$4,$5)`,
          [storedOffer.id, Number(tier.minimumQuantity), tier.maximumQuantity == null || tier.maximumQuantity === '' ? null : Number(tier.maximumQuantity),
            Number(tier.unitPrice || 0), tierIndex],
        );
    }
    for (let tierIndex = 0; tierIndex < (offer.deliveryTiers || []).length; tierIndex += 1) {
        const tier = offer.deliveryTiers[tierIndex];
        await client.query(
          `insert into configurable_catalog_delivery_tiers
           (offer_id,minimum_quantity,maximum_quantity,working_days,sort_order)
           values ($1,$2,$3,$4,$5)`,
          [storedOffer.id, Number(tier.minimumQuantity), tier.maximumQuantity == null || tier.maximumQuantity === '' ? null : Number(tier.maximumQuantity),
            Number(tier.workingDays || 0), tierIndex],
        );
    }
  }
  await client.query('delete from configurable_product_rules where family_id=$1', [familyId]);
  for (let ruleIndex = 0; ruleIndex < (body.productionRules || []).length; ruleIndex += 1) {
    const rule = body.productionRules[ruleIndex];
    const { rows: [storedRule] } = await client.query(
      `insert into configurable_product_rules
       (family_id,name,shape_label,material_label,finish_label,technique_label,priority)
       values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [familyId, rule.name || null, productType === 'STANDARD' ? null : (rule.shape || null),
        productType === 'STANDARD' ? null : rule.material,
        productType === 'STANDARD' ? null : (rule.finish || null),
        productType === 'STANDARD' ? null : rule.technique, ruleIndex],
    );
    for (let sequence = 0; sequence < (rule.processes || []).length; sequence += 1) {
      const process = rule.processes[sequence];
      let processId = /^[0-9a-f-]{36}$/i.test(String(process.processId || '')) ? process.processId : null;
      if (!processId) {
        const { rows: [existingProcess] } = await client.query(
          "select id from catalog_components where component_type='process' and lower(name)=lower($1) limit 1",
          [process.name],
        );
        if (existingProcess) {
          processId = existingProcess.id;
        } else {
          const baseCode = String(process.name || 'LAVORAZIONE')
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 60);
          const { rows: [createdProcess] } = await client.query(
            `insert into catalog_components
             (code,component_type,name,category,usage_mode,unit,description,active,track_stock,created_by,updated_by)
             values ($1,'process',$2,'Lavorazioni','service_operation','servizio','Creata dal Catalogo Prodotti Configurabili',true,false,$3,$3)
             on conflict (code) do update set name=excluded.name
             returning id`,
            [`PROC-${baseCode}`, process.name, userId],
          );
          processId = createdProcess.id;
        }
      }
      await client.query(
        `insert into configurable_product_rule_processes
         (rule_id,process_id,process_name,sequence,required,setup_minutes,unit_minutes,minimum_minutes,
          setup_cost,unit_cost,machine_hour_cost,material_labels,technique_labels,recommendation_note)
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [storedRule.id, processId, process.name, sequence, process.required !== false,
          Number(process.setupMinutes || 0), Number(process.unitMinutes || 0), Number(process.minimumMinutes || 0),
           Number(process.setupCost || 0), Number(process.unitCost || 0), Number(process.machineHourCost || 0),
           JSON.stringify(process.materials || []), JSON.stringify(process.techniques || []),
           String(process.recommendationNote || '').trim() || null],
      );
    }
  }
  return loadConfigurableFamily(client, familyId);
};

app.get('/api/product-categories', authenticate, adminOnly, async (_request, response) => {
  const { rows } = await pool.query('select * from product_categories order by sort_order,name');
  response.json({ categories: rows.map((row) => ({
    id: row.id,
    parentId: row.parent_id,
    name: row.name,
    slug: row.slug,
    active: row.active,
    sortOrder: row.sort_order,
    image: row.image,
  })) });
});

app.post('/api/product-categories', authenticate, adminOnly, async (request, response) => {
  const name = String(request.body.name || '').trim();
  if (!name) return response.status(400).json({ message: 'Nome categoria obbligatorio.' });
  const slug = String(request.body.slug || name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 180);
  try {
    const { rows: [row] } = await pool.query(
      `insert into product_categories(parent_id,name,slug,active,sort_order,image)
       values ($1,$2,$3,$4,$5,$6) returning *`,
      [request.body.parentId || null, name, slug || 'categoria', request.body.active !== false,
        Number(request.body.sortOrder || 0), request.body.image || null],
    );
    response.status(201).json({ category: {
      id: row.id, parentId: row.parent_id, name: row.name, slug: row.slug,
      active: row.active, sortOrder: row.sort_order, image: row.image,
    } });
  } catch (error) {
    response.status(error.code === '23505' ? 409 : 400).json({ message: error.message });
  }
});

app.patch('/api/product-categories/:id', authenticate, adminOnly, async (request, response) => {
  const current = await pool.query('select * from product_categories where id=$1', [request.params.id]);
  if (!current.rows[0]) return response.status(404).json({ message: 'Categoria non trovata.' });
  const parentId = request.body.parentId === undefined ? current.rows[0].parent_id : request.body.parentId || null;
  if (parentId) {
    const { rows: [cycle] } = await pool.query(
      `with recursive descendants as (
         select id from product_categories where id=$1
         union all
         select c.id from product_categories c join descendants d on c.parent_id=d.id
       ) select id from descendants where id=$2`,
      [request.params.id, parentId],
    );
    if (cycle) return response.status(400).json({ message: 'Una categoria non può diventare figlia di se stessa o di un discendente.' });
  }
  const { rows: [row] } = await pool.query(
    `update product_categories set
       parent_id=$2,name=$3,slug=$4,active=$5,sort_order=$6,image=$7,updated_at=now()
     where id=$1 returning *`,
    [request.params.id, parentId,
      String(request.body.name ?? current.rows[0].name).trim(),
      String(request.body.slug ?? current.rows[0].slug).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
      request.body.active ?? current.rows[0].active, Number(request.body.sortOrder ?? current.rows[0].sort_order),
      request.body.image === undefined ? current.rows[0].image : request.body.image],
  );
  response.json({ category: {
    id: row.id, parentId: row.parent_id, name: row.name, slug: row.slug,
    active: row.active, sortOrder: row.sort_order, image: row.image,
  } });
});

app.get('/api/configurable-product-families', authenticate, adminOnly, async (_request, response) => {
  const { rows } = await pool.query('select id from configurable_product_families where archived_at is null order by updated_at desc');
  const families = await Promise.all(rows.map((row) => loadConfigurableFamily(pool, row.id)));
  response.json({ families: families.filter(Boolean) });
});
app.post('/api/configurable-product-families', authenticate, adminOnly, async (request, response) => {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const family = await saveConfigurableFamily(client, request.body, request.user.id);
    await client.query('commit');
    response.status(201).json({ family });
  } catch (error) {
    await client.query('rollback');
    response.status(400).json({ message: error.message });
  } finally {
    client.release();
  }
});
app.patch('/api/configurable-product-families/:id', authenticate, adminOnly, async (request, response) => {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const family = await saveConfigurableFamily(client, request.body, request.user.id, request.params.id);
    await client.query('commit');
    response.json({ family });
  } catch (error) {
    await client.query('rollback');
    response.status(400).json({ message: error.message });
  } finally {
    client.release();
  }
});
app.delete('/api/configurable-product-families/:id', authenticate, adminOnly, async (request, response) => {
  const { rows: [row] } = await pool.query(
    'update configurable_product_families set archived_at=now(),active=false,updated_by=$2,updated_at=now() where id=$1 returning id',
    [request.params.id, request.user.id],
  );
  if (!row) return response.status(404).json({ message: 'Famiglia non trovata.' });
  response.json({ familyId: row.id });
});
app.post('/api/configurable-product-families/:id/duplicate', authenticate, adminOnly, async (request, response) => {
  const source = await loadConfigurableFamily(pool, request.params.id);
  if (!source) return response.status(404).json({ message: 'Famiglia non trovata.' });
  const client = await pool.connect();
  try {
    await client.query('begin');
    const family = await saveConfigurableFamily(client, {
      ...source,
      code: source.code ? `${source.code}-COPY` : null,
      name: `${source.name} · Copia`,
      active: false,
    }, request.user.id);
    await client.query('commit');
    response.status(201).json({ family });
  } catch (error) {
    await client.query('rollback');
    response.status(400).json({ message: error.message });
  } finally {
    client.release();
  }
});

const quoteResponse = async (row) => {
  const [{ rows: lines }, { rows: [dates] }] = await Promise.all([
    pool.query('select * from quote_lines where quote_id=$1 order by position', [row.id]),
    pool.query(`select to_char(date,'YYYY-MM-DD') date_text,
                       to_char(validity_date,'YYYY-MM-DD') validity_date_text
                from quotes where id=$1`, [row.id]),
  ]);
  return {
    id: row.id,
    number: row.number,
    date: dates?.date_text || sqlDate(row.date),
    customerName: row.customer_name,
    customerReference: row.customer_reference || '',
    validityDate: dates?.validity_date_text || null,
    status: row.status,
    notes: row.notes || '',
    internalTotal: Number(row.internal_total),
    subtotal: Number(row.subtotal),
    discountType: row.quote_discount_type,
    discountValue: Number(row.quote_discount_value),
    discountTotal: Number(row.discount_total),
    total: Number(row.total),
    estimatedMinutes: Number(row.estimated_minutes),
    availabilityStatus: row.availability_status,
    availabilityReason: row.availability_reason || '',
    snapshot: row.snapshot,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lines: lines.map((line) => ({
      id: line.id,
      position: line.position,
      familyId: line.family_id,
      description: line.description,
      quantity: Number(line.quantity),
      unitInternalCost: Number(line.unit_internal_cost),
      internalCost: Number(line.internal_cost),
      pricingMode: line.pricing_mode,
      pricingValue: Number(line.pricing_value),
      manualPrice: line.manual_price == null ? null : Number(line.manual_price),
      discountType: line.discount_type,
      discountValue: Number(line.discount_value),
      grossTotal: Number(line.gross_total),
      discountTotal: Number(line.discount_total),
      lineTotal: Number(line.line_total),
      estimatedMinutes: Number(line.estimated_minutes),
      availabilityStatus: line.availability_status,
      availabilityReason: line.availability_reason || '',
      snapshot: line.snapshot,
    })),
  };
};

const createQuote = async (body, userId) => {
  if (!String(body.customerName || '').trim()) throw new Error('Cliente obbligatorio.');
  if (!Array.isArray(body.lines) || !body.lines.length) throw new Error('Aggiungi almeno una riga al preventivo.');
  const lines = [];
  for (let index = 0; index < body.lines.length; index += 1) {
    lines.push(await resolveProductConfigurationSnapshot(body.lines[index]));
  }
  const subtotal = lines.reduce((sum, line) => sum + line.lineTotal, 0);
  const internalTotal = lines.reduce((sum, line) => sum + line.internalCost, 0);
  const discountType = ['percentage', 'fixed'].includes(body.discountType) ? body.discountType : 'none';
  const discountValue = Number(body.discountValue || 0);
  const quoteDiscount = discountType === 'percentage'
    ? subtotal * discountValue / 100
    : discountType === 'fixed' ? Math.min(subtotal, discountValue) : 0;
  const total = Math.max(0, subtotal - quoteDiscount);
  const estimatedMinutes = lines.reduce((sum, line) => sum + line.estimatedMinutes, 0);
  const availabilityStatus = lines.some((line) => line.availabilityStatus === 'unavailable')
    ? 'unavailable'
    : lines.some((line) => line.availabilityStatus === 'limited') ? 'limited' : 'available';
  const reason = lines.filter((line) => line.availabilityStatus !== 'available')
    .map((line) => `${line.description}: ${line.availabilityReason}`).join(' | ') || 'Tutte le configurazioni risultano realizzabili.';
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: [sequence] } = await client.query("select nextval('quote_number_sequence') n");
    const year = new Date().getFullYear();
    const number = `PRE-${year}-${String(sequence.n).padStart(5, '0')}`;
    const snapshot = {
      version: 1,
      capturedAt: new Date().toISOString(),
      customer: { name: String(body.customerName).trim(), reference: String(body.customerReference || '').trim() },
      source: 'configurable-product-engine',
    };
    const { rows: [quote] } = await client.query(
      `insert into quotes
       (number,date,customer_name,customer_reference,validity_date,status,notes,
        margin_mode,margin_value,quote_discount_type,quote_discount_value,internal_total,subtotal,
        discount_total,total,estimated_minutes,availability_status,availability_reason,snapshot,created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
       returning *`,
      [number, body.date || new Date().toISOString().slice(0, 10), String(body.customerName).trim(),
        String(body.customerReference || '').trim() || null, body.validityDate || null,
        'draft', String(body.notes || '').trim(), body.marginMode || 'markup',
        Number(body.marginValue || 0), discountType, discountValue, internalTotal, subtotal,
        quoteDiscount, total, estimatedMinutes, availabilityStatus, reason, JSON.stringify(snapshot), userId],
    );
    for (let position = 0; position < lines.length; position += 1) {
      const line = lines[position];
      await client.query(
        `insert into quote_lines
         (quote_id,position,family_id,description,quantity,unit_internal_cost,internal_cost,pricing_mode,
          pricing_value,manual_price,discount_type,discount_value,gross_total,discount_total,line_total,
          estimated_minutes,availability_status,availability_reason,snapshot)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
        [quote.id, position + 1, line.familyId, line.description, line.quantity, line.unitInternalCost,
          line.internalCost, line.pricingMode, line.pricingValue, line.manualPrice, line.discountType,
          line.discountValue, line.grossTotal, line.discountTotal, line.lineTotal, line.estimatedMinutes,
          line.availabilityStatus, line.availabilityReason, JSON.stringify(line.snapshot)],
      );
    }
    await client.query('commit');
    return quoteResponse(quote);
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
};

app.get('/api/quotes', authenticate, adminOnly, async (_request, response) => {
  const { rows } = await pool.query('select * from quotes order by date desc,created_at desc');
  response.json({ quotes: await Promise.all(rows.map(quoteResponse)) });
});

app.get('/api/catalog-order-pricing/:familyId', authenticate, adminOnly, async (request, response) => {
  const { rows: [pricing] } = await pool.query(
    'select * from configurable_catalog_pricing where family_id=$1 and active',
    [request.params.familyId],
  );
  response.json({ pricing: pricing ? { id: pricing.id, familyId: pricing.family_id, mode: pricing.mode, value: Number(pricing.value) } : { familyId: request.params.familyId, mode: 'markup', value: 100 } });
});
app.put('/api/catalog-order-pricing/:familyId', authenticate, adminOnly, async (request, response) => {
  const mode = String(request.body.mode || 'markup');
  if (!['margin', 'markup', 'manual'].includes(mode)) return response.status(400).json({ message: 'Regola prezzo catalogo non valida.' });
  const value = Number(request.body.value || 0);
  const { rows: [pricing] } = await pool.query(
    `insert into configurable_catalog_pricing(family_id,mode,value,active)
     values ($1,$2,$3,true)
     on conflict (family_id) where active
     do update set mode=excluded.mode,value=excluded.value,updated_at=now()
     returning *`,
    [request.params.familyId, mode, value],
  );
  response.json({ pricing: { id: pricing.id, familyId: pricing.family_id, mode: pricing.mode, value: Number(pricing.value) } });
});

app.get('/api/orders', authenticate, adminOnly, async (_request, response) => {
  const { rows } = await pool.query('select * from configurable_orders order by date desc,created_at desc');
  response.json({ orders: await Promise.all(rows.map(catalogOrderResponse)) });
});
app.get('/api/orders/:id', authenticate, adminOnly, async (request, response) => {
  const { rows: [order] } = await pool.query('select * from configurable_orders where id=$1', [request.params.id]);
  if (!order) return response.status(404).json({ message: 'Ordine non trovato.' });
  response.json({ order: await catalogOrderResponse(order) });
});
app.post('/api/orders/simulate', authenticate, adminOnly, async (request, response) => {
  try {
    if (!Array.isArray(request.body.lines) || !request.body.lines.length) {
      return response.status(400).json({ message: 'Aggiungi almeno una configurazione.' });
    }
    const lines = [];
    for (const line of request.body.lines) {
      lines.push(await resolveCatalogOrderLine({ ...line, urgent: line.urgent ?? request.body.urgent ?? false }));
    }
    const orderDate = request.body.date || new Date().toISOString().slice(0, 10);
    const workingDays = Math.max(...lines.map((line) => line.snapshot.catalogTiming.workingDays), 0);
    response.json({
      simulation: {
        lines: lines.map((line) => ({
          description: line.description,
          quantity: line.quantity,
          unitSalePrice: line.unitSalePrice,
          salePrice: line.salePrice,
          urgent: line.snapshot.configuration.urgent,
          availabilityStatus: line.availabilityStatus,
          availabilityReason: line.availabilityReason,
          workingDays: line.snapshot.catalogTiming.workingDays,
          catalogPricing: line.snapshot.catalogPricing,
          catalogTiming: line.snapshot.catalogTiming,
          processes: line.snapshot.processes,
          machines: line.snapshot.processes.map((process) => ({
            process: process.name,
            available: process.machines.filter((machine) => machine.status === 'available'),
          })),
          materialsSimulation: line.snapshot.materialsSimulation,
        })),
        saleTotal: lines.reduce((sum, line) => sum + line.salePrice, 0),
        workingDays,
        expectedDeliveryDate: addWorkingDays(orderDate, workingDays),
        availabilityStatus: lines.some((line) => line.availabilityStatus === 'unavailable')
          ? 'unavailable'
          : lines.some((line) => line.availabilityStatus === 'limited') ? 'limited' : 'available',
        inventoryChanged: false,
        source: 'catalog',
      },
    });
  } catch (error) {
    response.status(400).json({ message: error.message });
  }
});
app.post('/api/orders', authenticate, adminOnly, async (request, response) => {
  if (!String(request.body.customerName || '').trim()) return response.status(400).json({ message: 'Cliente obbligatorio.' });
  if (!Array.isArray(request.body.lines) || !request.body.lines.length) return response.status(400).json({ message: 'Aggiungi almeno una configurazione.' });
  const client = await pool.connect();
  const writtenAttachments = [];
  try {
    const resolved = [];
    for (const line of request.body.lines) resolved.push(await resolveCatalogOrderLine({
      ...line, urgent: line.urgent ?? request.body.urgent ?? false,
    }));
    if (resolved.some((line) => line.availabilityStatus === 'unavailable')) {
      throw new Error('Ordine bloccato: la configurazione non è disponibile.');
    }
    const internalTotal = resolved.reduce((sum, line) => sum + line.internalCost, 0);
    const saleTotal = resolved.reduce((sum, line) => sum + line.salePrice, 0);
    const marginTotal = saleTotal - internalTotal;
    const estimatedMinutes = resolved.reduce((sum, line) => sum + line.estimatedMinutes, 0);
    const availabilityStatus = resolved.some((line) => line.availabilityStatus === 'unavailable')
      ? 'unavailable'
      : resolved.some((line) => line.availabilityStatus === 'limited') ? 'limited' : 'available';
    const reason = resolved.filter((line) => line.availabilityStatus !== 'available')
      .map((line) => `${line.description}: ${line.availabilityReason}`).join(' | ')
      || 'Tutte le configurazioni risultano realizzabili.';
    await client.query('begin');
    const { rows: [sequence] } = await client.query("select nextval('order_number_sequence') n");
    const number = `ORD-${new Date().getFullYear()}-${String(sequence.n).padStart(5, '0')}`;
    const orderDate = request.body.date || new Date().toISOString().slice(0, 10);
    const expectedDeliveryDate = addWorkingDays(
      orderDate,
      Math.max(...resolved.map((line) => line.snapshot.catalogTiming.workingDays), 0),
    );
    const snapshot = {
      version: 1,
      capturedAt: new Date().toISOString(),
      source: 'catalog-configurable-order',
      pricingSource: 'catalog-price-list',
      customer: { name: String(request.body.customerName).trim(), reference: String(request.body.customerReference || '').trim() },
      catalogOnly: true,
      quoteId: null,
      materialsSimulation: { inventoryChanged: false, reservations: [] },
      futureProduction: resolved.map((line) => ({
        description: line.description,
        phases: line.snapshot.processes.map((process) => ({
          sequence: process.sequence,
          process: process.name,
          operator: null,
          machine: process.machine?.name || null,
          completed: false,
        })),
      })),
    };
    const { rows: [order] } = await client.query(
      `insert into configurable_orders
       (number,date,customer_name,customer_reference,priority,requested_date,expected_delivery_date,urgent,status,
        internal_notes,customer_notes,internal_total,sale_total,margin_total,estimated_minutes,
        availability_status,availability_reason,snapshot,created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       returning *`,
      [number, orderDate, String(request.body.customerName).trim(),
        String(request.body.customerReference || '').trim() || null, request.body.priority || 'normal',
        request.body.requestedDate || null, expectedDeliveryDate, resolved.some((line) => line.snapshot.configuration.urgent), 'draft',
        String(request.body.internalNotes || '').trim() || null, String(request.body.customerNotes || '').trim() || null,
        internalTotal, saleTotal, marginTotal, estimatedMinutes, availabilityStatus, reason,
        JSON.stringify(snapshot), request.user.id],
    );
    for (let index = 0; index < resolved.length; index += 1) {
      const line = resolved[index];
      const attachments = Array.isArray(request.body.lines[index].attachments) ? request.body.lines[index].attachments : [];
      const { rows: [storedLine] } = await client.query(
        `insert into configurable_order_lines
         (order_id,position,family_id,description,quantity,unit_sale_price,urgent,internal_cost,sale_price,margin_value,
          estimated_minutes,availability_status,availability_reason,attachments,snapshot)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
        [order.id, index + 1, line.familyId, line.description, line.quantity, line.unitSalePrice,
          line.snapshot.configuration.urgent, line.internalCost,
          line.salePrice, line.marginValue, line.estimatedMinutes, line.availabilityStatus,
          line.availabilityReason, '[]', JSON.stringify(line.snapshot)],
      );
      const persistedAttachments = [];
      for (const attachment of attachments) {
        const extension = path.extname(String(attachment.name || '')).toLowerCase();
        if (!['.pdf', '.svg', '.ai', '.png', '.jpg', '.jpeg', '.zip'].includes(extension)) {
          throw new Error(`Allegato non supportato: ${attachment.name}.`);
        }
        const match = /^data:[^;]+;base64,(.+)$/.exec(String(attachment.data || ''));
        if (!match) throw new Error(`Contenuto allegato non valido: ${attachment.name}.`);
        const content = Buffer.from(match[1], 'base64');
        if (content.length > 2 * 1024 * 1024) throw new Error(`Allegato troppo grande: ${attachment.name}.`);
        const safeName = path.basename(String(attachment.name || `allegato${extension}`)).replace(/[^\w.\- ()à-ÿ]/gi, '_');
        const relativePath = path.join('uploads', 'catalog-orders', number, `${randomUUID()}${extension}`);
        const absolutePath = path.resolve(process.cwd(), relativePath);
        await mkdir(path.dirname(absolutePath), { recursive: true });
        await writeFile(absolutePath, content);
        writtenAttachments.push(absolutePath);
        persistedAttachments.push({
          name: safeName,
          originalName: String(attachment.name || safeName),
          size: content.length,
          path: relativePath,
          type: String(attachment.type || ''),
          extension: extension.slice(1),
        });
      }
      await client.query('update configurable_order_lines set attachments=$2 where id=$1', [
        storedLine.id, JSON.stringify(persistedAttachments),
      ]);
      await client.query(
        'update configurable_order_lines set snapshot=jsonb_set(snapshot, \'{attachments}\', $2::jsonb) where id=$1',
        [storedLine.id, JSON.stringify(persistedAttachments)],
      );
      for (const process of line.snapshot.processes) {
        await client.query(
          `insert into configurable_order_processes
           (order_line_id,process_id,process_name,sequence,planned_date,assigned_machine_id,snapshot)
           values ($1,$2,$3,$4,$5,$6,$7)`,
          [storedLine.id, process.processId || null, process.name, process.sequence,
            expectedDeliveryDate, process.machine?.id || null, JSON.stringify(process)],
        );
      }
    }
    await client.query('commit');
    response.status(201).json({ order: await catalogOrderResponse(order) });
  } catch (error) {
    await client.query('rollback');
    await Promise.all(writtenAttachments.map((file) => rm(file, { force: true })));
    response.status(400).json({ message: error.message });
  } finally {
    client.release();
  }
});
app.patch('/api/orders/:id/status', authenticate, adminOnly, async (request, response) => {
  const status = String(request.body.status || '');
  if (!['draft', 'confirmed', 'in_production', 'ready', 'delivered', 'cancelled', 'archived'].includes(status)) {
    return response.status(400).json({ message: 'Stato ordine non valido.' });
  }
  const { rows: [order] } = await pool.query(
    'update configurable_orders set status=$2,updated_at=now() where id=$1 returning *',
    [request.params.id, status],
  );
  if (!order) return response.status(404).json({ message: 'Ordine non trovato.' });
  response.json({ order: await catalogOrderResponse(order) });
});
app.get('/api/quotes/:id', authenticate, adminOnly, async (request, response) => {
  const { rows: [quote] } = await pool.query('select * from quotes where id=$1', [request.params.id]);
  if (!quote) return response.status(404).json({ message: 'Preventivo non trovato.' });
  response.json({ quote: await quoteResponse(quote) });
});
app.post('/api/quotes', authenticate, adminOnly, async (request, response) => {
  try {
    response.status(201).json({ quote: await createQuote(request.body, request.user.id) });
  } catch (error) {
    response.status(400).json({ message: error.message });
  }
});
app.patch('/api/quotes/:id/status', authenticate, adminOnly, async (request, response) => {
  const status = String(request.body.status || '');
  if (!['draft', 'sent', 'accepted', 'rejected', 'expired', 'converted'].includes(status)) {
    return response.status(400).json({ message: 'Stato preventivo non valido.' });
  }
  const { rows: [quote] } = await pool.query(
    'update quotes set status=$2,updated_at=now() where id=$1 returning *',
    [request.params.id, status],
  );
  if (!quote) return response.status(404).json({ message: 'Preventivo non trovato.' });
  response.json({ quote: await quoteResponse(quote) });
});
app.post('/api/quotes/:id/duplicate', authenticate, adminOnly, async (request, response) => {
  const { rows: [stored] } = await pool.query('select * from quotes where id=$1', [request.params.id]);
  if (!stored) return response.status(404).json({ message: 'Preventivo non trovato.' });
  const existing = await quoteResponse(stored);
  const snapshotLines = existing.lines.map((line) => ({
    ...line,
    snapshot: line.snapshot,
  }));
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: [sequence] } = await client.query("select nextval('quote_number_sequence') n");
    const number = `PRE-${new Date().getFullYear()}-${String(sequence.n).padStart(5, '0')}`;
    const { rows: [quote] } = await client.query(
      `insert into quotes
       (number,date,customer_name,customer_reference,validity_date,status,notes,margin_mode,margin_value,
        quote_discount_type,quote_discount_value,internal_total,subtotal,discount_total,total,estimated_minutes,
        availability_status,availability_reason,snapshot,created_by)
       select $1,current_date,customer_name,customer_reference,validity_date,'draft',notes,margin_mode,margin_value,
        quote_discount_type,quote_discount_value,internal_total,subtotal,discount_total,total,estimated_minutes,
        availability_status,availability_reason,snapshot,$3
       from quotes where id=$2 returning *`,
      [number, existing.id, request.user.id],
    );
    for (const line of snapshotLines) {
      await client.query(
        `insert into quote_lines
         (quote_id,position,family_id,description,quantity,unit_internal_cost,internal_cost,pricing_mode,
          pricing_value,manual_price,discount_type,discount_value,gross_total,discount_total,line_total,
          estimated_minutes,availability_status,availability_reason,snapshot)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
        [quote.id, line.position, line.familyId, line.description, line.quantity, line.unitInternalCost,
          line.internalCost, line.pricingMode, line.pricingValue, line.manualPrice, line.discountType,
          line.discountValue, line.grossTotal, line.discountTotal, line.lineTotal, line.estimatedMinutes,
          line.availabilityStatus, line.availabilityReason, JSON.stringify(line.snapshot)],
      );
    }
    await client.query('commit');
    response.status(201).json({ quote: await quoteResponse(quote) });
  } catch (error) {
    await client.query('rollback');
    response.status(400).json({ message: error.message });
  } finally {
    client.release();
  }
});

app.get('/api/configurable-product-families/:id/availability', authenticate, adminOnly, async (request, response) => {
  const family = await loadConfigurableFamily(pool, request.params.id);
  if (!family) return response.status(404).json({ message: 'Famiglia non trovata.' });
  const material = String(request.query.material || '');
  const technique = String(request.query.technique || '');
  const shape = String(request.query.shape || '');
  const finish = String(request.query.finish || '');
  const compatible = family.compatibility?.[material]?.[technique] === true;
  const rules = family.productionRules.filter((rule) =>
    (!shape || rule.shape === shape)
    && rule.material === material
    && (!finish || !rule.finish || rule.finish === finish)
    && rule.technique === technique,
  );
  const results = [];
  let productionAvailable = true;
  for (const rule of rules) {
    for (const process of rule.processes) {
      let machines = [];
      if (process.processId) {
        const { rows } = await pool.query(`
          select m.name,m.status,pm.preferred,pm.priority
          from laboratory_process_machines pm
          join laboratory_machines m on m.id=pm.machine_id
          where pm.process_id=$1 and pm.active and m.active
          order by pm.preferred desc,pm.priority,m.name
        `, [process.processId]);
        machines = rows;
      }
      const usable = machines.filter((machine) => machine.status === 'available');
      const available = machines.length === 0 ? false : usable.length > 0;
      if (process.required && !available) productionAvailable = false;
      results.push({
        process: process.name,
        required: process.required,
        available,
        machines: machines.map((machine) => ({
          name: machine.name,
          status: machine.status,
          preferred: machine.preferred,
          usable: machine.status === 'available',
        })),
      });
    }
  }
  const componentAvailability = family.costComponents.filter((item) => item.componentType === 'material' && (!material || item.label === material));
  const materialsAvailable = componentAvailability.length === 0 || componentAvailability.every((item) => item.available);
  const status = !compatible || !productionAvailable || !materialsAvailable ? 'unavailable'
    : componentAvailability.length === 0 ? 'limited' : 'available';
  response.json({ status, compatible, materialsAvailable, rules: rules.length, processes: results });
});

app.get('/api/satellite-cash/admins', authenticate, async (_request, response) => {
  const { rows } = await pool.query("select id, display_name from users where role='admin' and active order by display_name");
  response.json({ admins: rows });
});
app.get('/api/satellite-cash', authenticate, async (request, response) => {
  const admin = request.user.role === 'admin';
  const { rows } = await pool.query(
    `select s.*, operator.display_name as operator_name, approver.display_name as approver_name,
      coalesce((select jsonb_agg(jsonb_set(to_jsonb(m), '{date}', to_jsonb(m.date::text)) order by m.created_at) from satellite_cash_movements m where m.satellite_cash_id=s.id),'[]'::jsonb) as movements
     from satellite_cash s
     join users operator on operator.id=s.operator_id
     left join users approver on approver.id=s.selected_admin_id
     where ($1 or s.operator_id=$2 or s.selected_admin_id=$2)
     order by s.created_at desc`,
    [admin, request.user.id],
  );
  const { rows: [storedIndex] } = await pool.query("select value from workspace_data where workspace_id='principale' and key=$1", [TRANSFER_INDEX_KEY]);
  let index = emptyTransferIndex();
  try { index = storedIndex?.value ? assertConsistentTransferIndex(JSON.parse(storedIndex.value)) : index; } catch (error) {
    console.error('Indice trasferimenti non valido durante lettura.', error.message);
  }
  const { rows: [auditRow] } = await pool.query("select value from workspace_data where workspace_id='principale' and key='cash-satellite-movement-audit'");
  let movementAudit = {};
  try { movementAudit = auditRow?.value ? JSON.parse(auditRow.value) : {}; } catch { movementAudit = {}; }
  const cashes = rows.map((cash) => ({
    ...cash,
    movements: (cash.movements || []).map((movement) => ({
      ...movement,
      officialMovementId: index.bySatelliteMovementId?.[movement.id]?.officialMovementId || null,
      transferType: index.bySatelliteMovementId?.[movement.id]?.transferType || null,
      transferDate: index.bySatelliteMovementId?.[movement.id]?.transferDate || null,
      history: movementAudit[movement.id] || [],
    })),
  }));
  response.json({ cashes });
});
app.post('/api/satellite-cash', authenticate, adminOnly, async (request, response) => {
  const amount = Number(request.body.openingBalance || 0);
  if (!Number.isFinite(amount) || amount < 0) return response.status(400).json({ message: 'Giacenza iniziale non valida.' });
  const { rows: [user] } = await pool.query("select id,active from users where id=$1", [request.body.operatorId]);
  if (!user?.active) return response.status(400).json({ message: 'Operatore non valido o sospeso.' });
  const { rows: [current] } = await pool.query("select id from satellite_cash where operator_id=$1 and status in ('open','pending_approval')", [request.body.operatorId]);
  if (current) return response.status(409).json({ message: 'L’operatore ha già una cassa satellite aperta.' });
  const { rows: [cash] } = await pool.query(
    'insert into satellite_cash (operator_id,created_by,opening_balance) values ($1,$2,$3) returning *',
    [request.body.operatorId, request.user.id, amount],
  );
  response.status(201).json({ cash });
  changes.emit('workspace', { key: 'satellite-cash-updated', updated_at: new Date().toISOString() });
});
app.post('/api/satellite-cash/:id/movements', authenticate, async (request, response) => {
  const { rows: [cash] } = await pool.query('select * from satellite_cash where id=$1', [request.params.id]);
  if (!cash || cash.status !== 'open' || (cash.operator_id !== request.user.id && request.user.role !== 'admin')) return response.status(403).json({ message: 'Cassa non modificabile.' });
  const amount = Number(request.body.amount || 0);
  if (!Number.isFinite(amount) || amount <= 0 || !String(request.body.description || '').trim()) return response.status(400).json({ message: 'Importo e descrizione sono obbligatori.' });
  const allocations = Object.fromEntries(['partyhouse', 'laboratorio', 'mascotte'].map((area) => [area, Math.max(0, Number(request.body.allocations?.[area] || 0))]));
  const allocated = Object.values(allocations).reduce((sum, value) => sum + value, 0);
  if (Math.abs(allocated - amount) >= 0.001) return response.status(400).json({ message: `La ripartizione (${allocated.toFixed(2)} €) deve coincidere con l’importo (${amount.toFixed(2)} €).` });
  const { rows: [movement] } = await pool.query(
    'insert into satellite_cash_movements (satellite_cash_id,created_by,date,direction,amount,register,area,description,supplier,supplier_id,attachment,allocations) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *',
    [cash.id, request.user.id, request.body.date, request.body.direction, amount, request.body.register, request.body.area, String(request.body.description).trim(), request.body.supplier || null, request.body.supplierId || null, request.body.attachment || null, allocations],
  );
  response.status(201).json({ movement });
  changes.emit('workspace', { key: 'satellite-cash-updated', updated_at: new Date().toISOString() });
});
app.post('/api/satellite-cash/:id/close', authenticate, async (request, response) => {
  const { rows: [cash] } = await pool.query('select * from satellite_cash where id=$1', [request.params.id]);
  if (!cash || cash.operator_id !== request.user.id || cash.status !== 'open') return response.status(403).json({ message: 'Solo l’operatore può chiudere la propria cassa aperta.' });
  const { rows: [admin] } = await pool.query("select id from users where id=$1 and role='admin' and active", [request.body.adminId]);
  if (!admin) return response.status(400).json({ message: 'Seleziona un amministratore valido.' });
  const { rows: [closed] } = await pool.query(
    "update satellite_cash set status='pending_approval', selected_admin_id=$2, closed_at=now() where id=$1 returning *",
    [cash.id, admin.id],
  );
  response.json({ cash: closed });
  changes.emit('workspace', { key: 'satellite-cash-updated', updated_at: new Date().toISOString() });
});
app.patch('/api/satellite-cash/:id/movements/:movementId', authenticate, async (request, response) => {
  const { rows: [cash] } = await pool.query('select * from satellite_cash where id=$1', [request.params.id]);
  if (!cash || cash.status === 'approved') return response.status(409).json({ message: 'Un movimento di una cassa approvata è in sola lettura.' });
  const canModify = cash.status === 'open'
    ? cash.operator_id === request.user.id
    : cash.selected_admin_id === request.user.id && request.user.role === 'admin';
  if (!canModify) return response.status(403).json({ message: 'Non hai i permessi per modificare questo movimento.' });
  const reason = String(request.body.reason || '').trim();
  if (!reason) return response.status(400).json({ message: 'La motivazione della modifica è obbligatoria.' });
  const amount = Number(request.body.amount || 0);
  const allocations = request.body.allocations || {};
  const allocated = Object.values(allocations).reduce((sum, value) => sum + Number(value || 0), 0);
  if (!Number.isFinite(amount) || amount <= 0 || Math.abs(amount - allocated) >= 0.001) {
    return response.status(400).json({ message: 'Importo e ripartizione devono coincidere.' });
  }
  const { rows: [current] } = await pool.query(
    'select * from satellite_cash_movements where id=$1 and satellite_cash_id=$2',
    [request.params.movementId, request.params.id],
  );
  if (!current) return response.status(404).json({ message: 'Movimento satellite non trovato.' });
  const entry = {
    userId: request.user.id,
    userName: request.user.display_name,
    timestamp: new Date().toISOString(),
    reason,
    before: auditMovementSnapshot(current),
    after: auditMovementSnapshot(request.body),
  };
  const nextAllocations = {
    partyhouse: Number(allocations.partyhouse || 0),
    laboratorio: Number(allocations.laboratorio || 0),
    mascotte: Number(allocations.mascotte || 0),
  };
  const { rows: [movement] } = await pool.query(
    `update satellite_cash_movements
       set date=$3, direction=$4, amount=$5, register=$6, area=$7, description=$8,
           supplier=$9, supplier_id=$10, attachment=$11, allocations=$12, updated_at=now()
     where id=$1 and satellite_cash_id=$2 returning *`,
    [
      request.params.movementId, request.params.id, request.body.date, request.body.direction,
      amount, request.body.register, request.body.area, String(request.body.description || '').trim(),
      request.body.supplier || null, request.body.supplierId || null, request.body.attachment || null,
      nextAllocations,
    ],
  );
  const { rows: [auditRow] } = await pool.query("select value from workspace_data where workspace_id='principale' and key='cash-satellite-movement-audit'");
  const auditIndex = auditRow?.value ? JSON.parse(auditRow.value) : {};
  auditIndex[current.id] = [...(auditIndex[current.id] || []), entry];
  await pool.query(
    `insert into workspace_data (workspace_id,key,value,updated_by) values ('principale','cash-satellite-movement-audit',$1,$2)
     on conflict (workspace_id,key) do update set value=excluded.value,updated_by=excluded.updated_by,updated_at=now()`,
    [JSON.stringify(auditIndex), request.user.id],
  );
  response.json({ movement });
});

app.delete('/api/satellite-cash/:id/movements/:movementId', authenticate, async (request, response) => {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: [cash] } = await client.query('select * from satellite_cash where id=$1 for update', [request.params.id]);
    if (!cash || cash.status !== 'open' || cash.operator_id !== request.user.id) {
      await client.query('rollback');
      return response.status(cash?.status === 'open' ? 403 : 409).json({
        message: cash?.status === 'open'
          ? 'Puoi eliminare soltanto i movimenti della tua cassa.'
          : 'I movimenti di una cassa chiusa o approvata non possono essere eliminati.',
      });
    }
    const { rows: [movement] } = await client.query(
      'delete from satellite_cash_movements where id=$1 and satellite_cash_id=$2 returning *',
      [request.params.movementId, request.params.id],
    );
    if (!movement) {
      await client.query('rollback');
      return response.status(404).json({ message: 'Movimento satellite non trovato.' });
    }
    const { rows: [auditRow] } = await client.query(
      "select value from workspace_data where workspace_id='principale' and key='cash-satellite-movement-audit' for update",
    );
    const auditIndex = auditRow?.value ? JSON.parse(auditRow.value) : {};
    auditIndex[movement.id] = [
      ...(auditIndex[movement.id] || []),
      {
        action: 'delete',
        userId: request.user.id,
        userName: request.user.display_name,
        timestamp: new Date().toISOString(),
        reason: 'Eliminazione del movimento da cassa satellite aperta.',
        before: auditMovementSnapshot(movement),
        after: null,
      },
    ];
    await client.query(
      `insert into workspace_data (workspace_id,key,value,updated_by) values ('principale','cash-satellite-movement-audit',$1,$2)
       on conflict (workspace_id,key) do update set value=excluded.value,updated_by=excluded.updated_by,updated_at=now()`,
      [JSON.stringify(auditIndex), request.user.id],
    );
    await client.query('commit');
    changes.emit('workspace', { key: 'satellite-cash-updated', updated_at: new Date().toISOString() });
    response.json({ movementId: movement.id });
  } catch (error) {
    await client.query('rollback');
    response.status(500).json({ message: error.message });
  } finally {
    client.release();
  }
});

app.patch('/api/cash/movements/:movementId', authenticate, adminOnly, async (request, response) => {
  const reason = String(request.body.reason || '').trim();
  if (!reason) return response.status(400).json({ message: 'La motivazione della modifica è obbligatoria.' });
  const amount = Number(request.body.amount || 0);
  const allocations = request.body.allocations || {};
  const allocated = Object.values(allocations).reduce((sum, value) => sum + Number(value || 0), 0);
  if (!Number.isFinite(amount) || amount <= 0 || Math.abs(amount - allocated) >= 0.001) {
    return response.status(400).json({ message: 'Importo e ripartizione devono coincidere.' });
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: [stored] } = await client.query("select value from workspace_data where workspace_id='principale' and key='cash-manual-costs' for update");
    const movements = stored?.value ? JSON.parse(stored.value) : [];
    let index = movements.findIndex((movement) => movement.id === request.params.movementId);
    let previous = index >= 0 ? movements[index] : null;
    if (!previous && request.body.sourceMovement?.id === request.params.movementId) {
      previous = request.body.sourceMovement;
      movements.push(previous);
      index = movements.length - 1;
    }
    if (!previous) throw new Error('Movimento ufficiale non trovato.');
    const next = {
      ...previous,
      date: request.body.date,
      destination: request.body.destination,
      direction: request.body.direction,
      amount,
      supplier: request.body.supplier || '',
      supplierId: request.body.supplierId || '',
      counterpartyType: request.body.counterpartyType || previous.counterpartyType || 'supplier',
      counterpartyId: request.body.counterpartyId ?? previous.counterpartyId ?? previous.supplierId ?? '',
      counterpartyName: request.body.counterpartyName ?? previous.counterpartyName ?? previous.supplier ?? '',
      description: request.body.description.trim(),
      attachment: request.body.attachment || null,
      allocations: {
        partyhouse: Number(allocations.partyhouse || 0),
        laboratorio: Number(allocations.laboratorio || 0),
        mascotte: Number(allocations.mascotte || 0),
      },
      history: [
        ...(Array.isArray(previous.history) ? previous.history : []),
        {
          userId: request.user.id,
          userName: request.user.display_name,
          timestamp: new Date().toISOString(),
          reason,
          before: auditMovementSnapshot(previous),
          after: auditMovementSnapshot(request.body),
        },
      ],
    };
    movements[index] = next;
    const value = JSON.stringify(movements);
    await client.query(
      "update workspace_data set value=$1,updated_by=$2,updated_at=now() where workspace_id='principale' and key='cash-manual-costs'",
      [value, request.user.id],
    );
    await client.query('commit');
    changes.emit('workspace', { key: 'cash-manual-costs', value, updated_at: new Date().toISOString() });
    response.json({ movement: next, officialMovements: value });
  } catch (error) {
    await client.query('rollback');
    response.status(409).json({ message: error.message });
  } finally {
    client.release();
  }
});
app.post('/api/satellite-cash/:id/approve', authenticate, adminOnly, async (request, response) => {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: [cash] } = await client.query("select s.*, u.display_name as operator_name from satellite_cash s join users u on u.id=s.operator_id where s.id=$1 and s.status='pending_approval' for update of s", [request.params.id]);
    if (!cash || cash.selected_admin_id !== request.user.id) throw new Error('Solo l’amministratore destinatario può approvare questa cassa.');
    const { rows: movements } = await client.query("select id, satellite_cash_id, created_by, date::text as date, direction, amount, register, area, description, supplier, supplier_id, attachment, allocations, created_at, updated_at from satellite_cash_movements where satellite_cash_id=$1 order by created_at", [cash.id]);
    const { rows: [existing] } = await client.query("select value from workspace_data where workspace_id='principale' and key='cash-manual-costs' for update");
    const costs = existing?.value ? JSON.parse(existing.value) : [];
    const { rows: [indexRow] } = await client.query("select value from workspace_data where workspace_id='principale' and key=$1 for update", [TRANSFER_INDEX_KEY]);
    let transferIndex = indexRow?.value ? assertConsistentTransferIndex(JSON.parse(indexRow.value)) : transferIndexFromOfficialMovements(costs);
    const approvalTransferDate = new Date().toISOString();
    const existingCashLink = transferIndex.bySatelliteCashId[cash.id];
    if (existingCashLink?.openingOfficialMovementId) throw new Error(`Affidamento già collegato per la cassa ${cash.id}`);
    if (existingCashLink?.returnOfficialMovementId) throw new Error(`Rientro già collegato per la cassa ${cash.id}`);
    for (const movement of movements) {
      if (transferIndex.bySatelliteMovementId[movement.id]) {
        throw new Error(`satelliteMovementId duplicato: ${movement.id}`);
      }
    }
    const assertOfficialIdAvailable = (officialId) => {
      if (costs.some((movement) => movement.id === officialId) || transferIndex.byOfficialMovementId[officialId]) {
        throw new Error(`officialMovementId duplicato: ${officialId}`);
      }
      return officialId;
    };
    costs.push({
      id: assertOfficialIdAvailable(randomUUID()),
      satelliteCashId: cash.id,
      transferType: 'opening',
      transferDate: approvalTransferDate,
      date: sqlDate(cash.created_at),
      destination: 'Contanti',
      description: `Affidamento cassa satellite · ${cash.operator_name}`,
      amount: Number(cash.opening_balance),
      direction: 'expense',
      supplier: 'Cassa satellite',
      allocations: {},
    });
    for (const movement of movements) {
      const destination = movement.register === 'cash' ? 'Contanti' : movement.register === 'bank' ? 'Banca' : 'Altro';
      const allocations = Object.keys(movement.allocations || {}).length
        ? movement.allocations
        : { partyhouse: 0, laboratorio: 0, mascotte: 0, [movement.area]: Number(movement.amount) };
      const official = {
        id: assertOfficialIdAvailable(randomUUID()),
        satelliteCashId: cash.id,
        satelliteMovementId: movement.id,
        transferType: 'movement',
        transferDate: approvalTransferDate,
        date: sqlDate(movement.date),
        destination,
        description: movement.description,
        satellite_operator: cash.operator_name,
        amount: Number(movement.amount),
        direction: movement.direction,
        supplier: movement.supplier || '',
        supplierId: movement.supplier_id || null,
        attachment: movement.attachment || null,
        satellite_operator: cash.operator_name,
        allocations,
      };
      costs.push(official);
    }
    const finalBalance = Number(cash.opening_balance) + movements.reduce((sum, movement) =>
      sum + (movement.direction === 'income' ? 1 : -1) * Number(movement.amount), 0);
    costs.push({
      id: assertOfficialIdAvailable(randomUUID()),
      satelliteCashId: cash.id,
      transferType: 'return',
      transferDate: approvalTransferDate,
      date: sqlDate(cash.closed_at || new Date()),
      destination: 'Contanti',
      description: `Rientro cassa satellite · ${cash.operator_name}`,
      amount: finalBalance,
      direction: 'income',
      supplier: 'Cassa satellite',
      allocations: {},
    });
    await client.query(
      `insert into workspace_data (workspace_id,key,value,updated_by) values ('principale','cash-manual-costs',$1,$2)
       on conflict (workspace_id,key) do update set value=excluded.value, updated_by=excluded.updated_by, updated_at=now()`,
      [JSON.stringify(costs), request.user.id],
    );
    const newIndex = transferIndexFromOfficialMovements(costs);
    const newRelations = Object.keys(newIndex.byOfficialMovementId).filter((id) => !transferIndex.byOfficialMovementId[id]);
    for (const officialId of newRelations) {
      const relation = newIndex.byOfficialMovementId[officialId];
      if (transferIndex.byOfficialMovementId[officialId]) throw new Error(`officialMovementId duplicato: ${officialId}`);
      if (relation.satelliteMovementId && transferIndex.bySatelliteMovementId[relation.satelliteMovementId]) throw new Error(`satelliteMovementId duplicato: ${relation.satelliteMovementId}`);
      if (relation.transferType === 'opening' && transferIndex.bySatelliteCashId[relation.satelliteCashId]?.openingOfficialMovementId) throw new Error(`Affidamento già collegato per la cassa ${relation.satelliteCashId}`);
      if (relation.transferType === 'return' && transferIndex.bySatelliteCashId[relation.satelliteCashId]?.returnOfficialMovementId) throw new Error(`Rientro già collegato per la cassa ${relation.satelliteCashId}`);
    }
    if (newRelations.length !== movements.length + 2) throw new Error('Numero collegamenti trasferiti incoerente.');
    await client.query(
      `insert into workspace_data (workspace_id,key,value,updated_by) values ('principale',$1,$2,$3)
       on conflict (workspace_id,key) do update set value=excluded.value,updated_by=excluded.updated_by,updated_at=now()`,
      [TRANSFER_INDEX_KEY, JSON.stringify(newIndex), request.user.id],
    );
    const { rows: [approved] } = await client.query("update satellite_cash set status='approved',approved_at=now() where id=$1 returning *", [cash.id]);
    await client.query('commit');
    const value = JSON.stringify(costs);
    changes.emit('workspace', { key: 'cash-manual-costs', value, updated_at: new Date().toISOString() });
    changes.emit('workspace', { key: TRANSFER_INDEX_KEY, value: JSON.stringify(newIndex), updated_at: new Date().toISOString() });
    changes.emit('workspace', { key: 'satellite-cash-updated', updated_at: new Date().toISOString() });
    response.json({ cash: approved, officialMovements: value });
  } catch (error) {
    await client.query('rollback');
    console.error('Approvazione cassa satellite interrotta per errore di coerenza.', {
      cashId: request.params.id,
      userId: request.user.id,
      message: error.message,
    });
    response.status(409).json({ message: error.message });
  } finally {
    client.release();
  }
});

app.post('/api/auth/change-password', authenticate, async (request, response) => {
  const password = String(request.body.password || '');
  if (password.length < 8) return response.status(400).json({ message: 'La nuova password deve avere almeno 8 caratteri.' });
  const passwordHash = await bcrypt.hash(password, 12);
  const { rows: [user] } = await pool.query(
    'update users set password_hash=$2, must_change_password=false, updated_at=now() where id=$1 returning *',
    [request.user.id, passwordHash],
  );
  response.json({ user: publicUser(user) });
});

app.get('/api/workspace', authenticate, async (request, response) => {
  if (isRoomAssistant(request.user)) {
    return response.json({ rows: [] });
  }
  const { rows } = await pool.query("select key,value,updated_at from workspace_data where workspace_id='principale'");
  response.json({ rows: rows.filter((row) => canAccessWorkspaceKey(request.user, row.key)) });
});
app.put('/api/workspace/:key', authenticate, async (request, response) => {
  if (isRoomAssistant(request.user)) {
    return response.status(403).json({ message: 'Gli assistenti di sala utilizzano esclusivamente il modulo Scarico magazzino.' });
  }
  if (!canAccessWorkspaceKey(request.user, request.params.key)) {
    return response.status(403).json({ message: 'Non hai i permessi per modificare i dati ufficiali di Cassa.' });
  }
  const value = typeof request.body.value === 'string' ? request.body.value : JSON.stringify(request.body.value);
  const { rows: [row] } = await pool.query(
    `insert into workspace_data (workspace_id,key,value,updated_by) values ('principale',$1,$2,$3)
     on conflict (workspace_id,key) do update set value=excluded.value, updated_by=excluded.updated_by, updated_at=now()
     returning key,value,updated_at`,
    [request.params.key, value, request.user.id],
  );
  changes.emit('workspace', row);
  response.json(row);
});
app.get('/api/workspace/events', authenticate, (request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  const send = (row) => {
    if (canAccessWorkspaceKey(request.user, row.key)) response.write(`data: ${JSON.stringify(row)}\n\n`);
  };
  changes.on('workspace', send);
  request.on('close', () => changes.off('workspace', send));
});

const roomAssistantOnly = (request, response, next) => {
  if (!isRoomAssistant(request.user) && request.user.role !== 'admin') {
    return response.status(403).json({ message: 'Area riservata agli assistenti di sala.' });
  }
  return next();
};

const readWorkspaceJson = async (key, fallback) => {
  const { rows: [row] } = await pool.query(
    "select value from workspace_data where workspace_id='principale' and key=$1",
    [key],
  );
  if (!row?.value) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
};

app.get('/api/assistant/events/today', authenticate, roomAssistantOnly, async (_request, response) => {
  const today = localDateKey();
  const [events, products, movements] = await Promise.all([
    readWorkspaceJson('partyhouse-event-bookings', []),
    readWorkspaceJson('warehouse-products', []),
    readWorkspaceJson('warehouse-movements', []),
  ]);
  const stock = (movements || []).reduce((result, movement) => {
    result[movement.productId] = (result[movement.productId] || 0)
      + (movement.type === 'load' ? 1 : -1) * Number(movement.quantity || 0);
    return result;
  }, {});
  const todayEvents = (events || [])
    .filter((event) => event.date === today && !event.archived && event.bookingType !== 'option')
    .sort((a, b) => String(a.start || '').localeCompare(String(b.start || '')))
    .map((event) => ({
      id: event.id,
      date: event.date,
      start: event.start,
      startEnd: event.startEnd,
      room: event.room,
      name: [event.celebrantFirstName, event.celebrantLastName].filter(Boolean).join(' ')
        || event.clientName
        || event.title
        || 'Evento',
      packageName: event.packageName,
      guests: Number(event.childrenCount || 0) + Number(event.adultsCount || 0),
      warehouseLoads: (Array.isArray(event.warehouseDraftLoads) ? event.warehouseDraftLoads : event.warehouseLoads || [])
        .map((load) => ({
          id: load.id,
          productId: load.productId,
          code: load.code,
          description: load.description,
          quantity: Number(load.quantity || 0),
        })),
      warehouseUnloadConfirmed: Boolean(event.warehouseUnloadConfirmed),
      warehouseDraftSavedAt: event.warehouseDraftSavedAt || null,
    }));
  response.json({
    date: today,
    events: todayEvents,
    products: (products || []).map((product) => ({
      id: product.id,
      code: product.code,
      name: product.name || product.description,
      image: product.image || null,
      unit: product.unit || 'pz',
      portioned: Boolean(product.portioned),
      unloadStep: Boolean(product.portioned) ? Math.max(0.01, Number(product.unloadStep || 0.5)) : 1,
      stock: Number(stock[product.id] || 0),
    })),
  });
});

app.put('/api/assistant/events/:id/unload-draft', authenticate, roomAssistantOnly, async (request, response) => {
  if (!Array.isArray(request.body.loads)) return response.status(400).json({ message: 'Bozza scarico non valida.' });
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: [row] } = await client.query(
      "select value from workspace_data where workspace_id='principale' and key='partyhouse-event-bookings' for update",
    );
    const events = row?.value ? JSON.parse(row.value) : [];
    const eventIndex = events.findIndex((event) => event.id === request.params.id && event.date === localDateKey() && !event.archived);
    if (eventIndex < 0) throw new Error('L’evento non è disponibile oppure non è previsto per oggi.');
    if (events[eventIndex].warehouseUnloadConfirmed) throw new Error('L’evento è già chiuso: lo scarico definitivo non può essere modificato.');
    const { rows: [productRow] } = await client.query(
      "select value from workspace_data where workspace_id='principale' and key='warehouse-products'",
    );
    const products = productRow?.value ? JSON.parse(productRow.value) : [];
    const loads = request.body.loads.map((load) => {
      const product = products.find((item) => item.id === load.productId);
      const quantity = Number(load.quantity);
      if (!product) throw new Error('Articolo di magazzino non valido.');
      const step = product.portioned ? Math.max(0.01, Number(product.unloadStep || 0.5)) : 1;
      if (!Number.isFinite(quantity) || quantity <= 0 || Math.abs(quantity / step - Math.round(quantity / step)) > 0.000001) {
        throw new Error(`Quantità non valida per ${product.code || product.description}. Usa incrementi di ${step}.`);
      }
      return {
        id: load.id || randomUUID(),
        productId: product.id,
        code: product.code,
        description: product.name || product.description,
        quantity,
      };
    });
    events[eventIndex] = {
      ...events[eventIndex],
      warehouseDraftLoads: loads,
      warehouseDraftSavedAt: new Date().toISOString(),
      warehouseDraftSavedBy: request.user.id,
    };
    const value = JSON.stringify(events);
    await client.query(
      `update workspace_data set value=$2,updated_by=$3,updated_at=now()
       where workspace_id='principale' and key=$1`,
      ['partyhouse-event-bookings', value, request.user.id],
    );
    await client.query('commit');
    changes.emit('workspace', { key: 'partyhouse-event-bookings', value, updated_at: new Date().toISOString() });
    response.json({ savedAt: events[eventIndex].warehouseDraftSavedAt });
  } catch (error) {
    await client.query('rollback');
    response.status(409).json({ message: error.message });
  } finally {
    client.release();
  }
});

app.put('/api/assistant/events/:id/unload', authenticate, roomAssistantOnly, async (request, response) => {
  const loads = Array.isArray(request.body.loads) ? request.body.loads : null;
  if (!loads) return response.status(400).json({ message: 'Elenco scarico non valido.' });
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows } = await client.query(
      "select key,value from workspace_data where workspace_id='principale' and key=any($1) for update",
      [['partyhouse-event-bookings', 'warehouse-products', 'warehouse-movements']],
    );
    const parse = (key, fallback) => {
      const value = rows.find((row) => row.key === key)?.value;
      try { return value ? JSON.parse(value) : fallback; } catch { return fallback; }
    };
    const events = parse('partyhouse-event-bookings', []);
    const products = parse('warehouse-products', []);
    const movements = parse('warehouse-movements', []);
    const eventIndex = events.findIndex((event) => event.id === request.params.id && event.date === localDateKey() && !event.archived);
    if (eventIndex < 0) throw new Error('L’evento non è disponibile oppure non è previsto per oggi.');
    if (events[eventIndex].warehouseUnloadConfirmed) throw new Error('L’evento è già chiuso.');
    const stockWithoutEvent = movements.reduce((result, movement) => {
      if (movement.eventId === request.params.id) return result;
      result[movement.productId] = (result[movement.productId] || 0)
        + (movement.type === 'load' ? 1 : -1) * Number(movement.quantity || 0);
      return result;
    }, {});
    const normalized = loads.map((load) => {
      const product = products.find((item) => item.id === load.productId);
      const quantity = Number(load.quantity);
      if (!product) throw new Error('Articolo di magazzino non valido.');
      const step = product.portioned ? Math.max(0.01, Number(product.unloadStep || 0.5)) : 1;
      if (!Number.isFinite(quantity) || quantity <= 0 || Math.abs(quantity / step - Math.round(quantity / step)) > 0.000001) {
        throw new Error(`Quantità non valida per ${product.code || product.description}. Usa incrementi di ${step}.`);
      }
      if (quantity > Number(stockWithoutEvent[product.id] || 0)) throw new Error(`Giacenza insufficiente per ${product.code || product.description}.`);
      return {
        id: load.id && typeof load.id === 'string' ? load.id : randomUUID(),
        productId: product.id,
        code: product.code,
        description: product.name || product.description,
        quantity,
        unitCost: Number(product.price || 0),
      };
    });
    const duplicateProduct = normalized.find((load, index) => normalized.findIndex((item) => item.productId === load.productId) !== index);
    if (duplicateProduct) throw new Error('Ogni articolo può comparire una sola volta nello scarico.');
    const warehouseCost = normalized.reduce((sum, load) => sum + load.quantity * load.unitCost, 0);
    events[eventIndex] = {
      ...events[eventIndex],
      warehouseLoads: normalized,
      warehouseUnloadConfirmed: true,
      warehouseCost,
      warehouseDraftLoads: [],
      warehouseDraftSavedAt: null,
      warehouseClosedAt: new Date().toISOString(),
      warehouseUnloadBy: {
        userId: request.user.id,
        userName: request.user.display_name,
        updatedAt: new Date().toISOString(),
      },
    };
    const retained = movements.filter((movement) => movement.eventId !== request.params.id);
    const eventMovements = normalized.map((load) => ({
      id: `event-${request.params.id}-${load.id}`,
      eventId: request.params.id,
      productId: load.productId,
      type: 'unload',
      quantity: load.quantity,
      date: events[eventIndex].date,
      notes: `Scarico evento ${events[eventIndex].clientName || events[eventIndex].title || ''}`,
      createdAt: new Date().toISOString(),
    }));
    for (const key of ['partyhouse-event-bookings', 'warehouse-movements']) {
      const value = JSON.stringify(key === 'partyhouse-event-bookings' ? events : [...retained, ...eventMovements]);
      await client.query(
        `insert into workspace_data (workspace_id,key,value,updated_by) values ('principale',$1,$2,$3)
         on conflict (workspace_id,key) do update set value=excluded.value,updated_by=excluded.updated_by,updated_at=now()`,
        [key, value, request.user.id],
      );
      changes.emit('workspace', { key, value, updated_at: new Date().toISOString() });
    }
    await client.query('commit');
    response.json({ closedAt: events[eventIndex].warehouseClosedAt });
  } catch (error) {
    await client.query('rollback');
    response.status(409).json({ message: error.message });
  } finally {
    client.release();
  }
});

const distPath = path.resolve(process.cwd(), 'dist');
app.use(express.static(distPath));
app.get(/^(?!\/api(?:\/|$)).*/, (_request, response) => {
  response.sendFile(path.join(distPath, 'index.html'));
});

await ensureAdmin();
await restoreSatelliteTransferLinks();
await cleanupOrphanedRestoreTests();
await recoverInterruptedSynchronizationJobs({ startup: true });
await recoverInterruptedDeployJobs();
await recoverInterruptedDatabaseRestoreJobs();
await initializeBackupScheduler();

const httpServer = app.listen(config.port, '0.0.0.0', () => console.log(`Gestionale API attiva su http://0.0.0.0:${config.port}`));
let shuttingDown = false;
const shutdown = (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  stopBackupScheduler();
  cleanupLocalPublishPreviews().catch(() => {});
  const forcedClose = setTimeout(() => {
    httpServer.closeAllConnections?.();
  }, 2000);
  forcedClose.unref();
  httpServer.closeIdleConnections?.();
  httpServer.close(() => {
    clearTimeout(forcedClose);
    pool.end().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 10000).unref();
  console.log(`Arresto API avviato (${signal}).`);
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
let applicationPoolQuiesced = false;
process.on('SIGUSR2', async () => {
  if (applicationPoolQuiesced) return;
  applicationPoolQuiesced = true;
  console.error('Application database pool quiesce requested.', { pid: process.pid });
  await closeApplicationPool().catch((error) => {
    console.error('Application database pool quiesce failed.', { error: error.message });
  });
});
process.on('SIGUSR1', async () => {
  if (!applicationPoolQuiesced) return;
  reopenApplicationPool();
  applicationPoolQuiesced = false;
  console.error('Application database pool reopened.', { pid: process.pid });
});
