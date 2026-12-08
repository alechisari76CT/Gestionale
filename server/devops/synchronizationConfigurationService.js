import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import QRCode from 'qrcode';
import { config } from '../config.js';

const CONFIGURATION_FILE = () => process.env.GESTIONALE_SYNC_CONFIGURATION_FILE
  ? path.resolve(process.env.GESTIONALE_SYNC_CONFIGURATION_FILE)
  : path.resolve(process.cwd(), '.local', 'sync-configuration.enc');
const KEY = () => createHash('sha256').update(`${config.jwtSecret}:gestionale-sync-configuration`).digest();

export class SynchronizationConfigurationError extends Error {
  constructor(message, statusCode = 503, code = 'SYNC_CONFIGURATION_ERROR') {
    super(message);
    this.name = 'SynchronizationConfigurationError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const encrypt = (value) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', KEY(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return JSON.stringify({
    version: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    payload: encrypted.toString('base64'),
  });
};

const decrypt = (text) => {
  const envelope = JSON.parse(text);
  if (envelope.version !== 1) throw new Error('Formato configurazione non supportato.');
  const decipher = createDecipheriv('aes-256-gcm', KEY(), Buffer.from(envelope.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  return JSON.parse(Buffer.concat([
    decipher.update(Buffer.from(envelope.payload, 'base64')),
    decipher.final(),
  ]).toString('utf8'));
};

const readStoredConfiguration = async () => {
  const encrypted = await readFile(CONFIGURATION_FILE(), 'utf8').catch(() => null);
  if (!encrypted) return null;
  try {
    return decrypt(encrypted);
  } catch {
    throw new SynchronizationConfigurationError(
      'La configurazione cifrata non è leggibile. Eliminala e configurala nuovamente.',
      422,
      'SYNC_CONFIGURATION_CORRUPT',
    );
  }
};

const storeConfiguration = async (settings) => {
  const filePath = CONFIGURATION_FILE();
  await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, encrypt(settings), { mode: 0o600, flag: 'wx' });
  await chmod(temporaryPath, 0o600);
  await rename(temporaryPath, filePath);
  return settings;
};

const normalizeUrl = (value) => {
  let url;
  try {
    url = new URL(String(value || '').trim());
  } catch {
    throw new SynchronizationConfigurationError('URL produzione non valido.', 422, 'SYNC_URL_INVALID');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new SynchronizationConfigurationError('URL produzione non consentito.', 422, 'SYNC_URL_INVALID');
  }
  return url.toString().replace(/\/$/, '');
};

const validateSecret = (value) => {
  const secret = String(value || '').trim();
  if (secret.length < 32 || secret.length > 256 || !/^[A-Za-z0-9_.-]+$/.test(secret)) {
    throw new SynchronizationConfigurationError(
      'Il segreto deve contenere almeno 32 caratteri sicuri.',
      422,
      'SYNC_SECRET_INVALID',
    );
  }
  return secret;
};

export async function resolveSynchronizationConfiguration() {
  const stored = await readStoredConfiguration();
  const productionUrl = stored?.productionUrl || config.productionDevOpsUrl || '';
  const uploadSecret = stored?.uploadSecret || config.publishUploadSecret || '';
  return {
    productionUrl: productionUrl ? normalizeUrl(productionUrl) : '',
    uploadSecret,
    source: stored ? 'encrypted' : config.publishUploadSecret ? 'environment' : 'missing',
  };
}

export async function initializeSynchronizationConfiguration() {
  const current = await resolveSynchronizationConfiguration();
  if (current.productionUrl && current.uploadSecret) return current;
  return storeConfiguration({
    productionUrl: current.productionUrl || 'http://partyservice.it',
    uploadSecret: current.uploadSecret || randomBytes(32).toString('base64url'),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }).then(() => resolveSynchronizationConfiguration());
}

export async function saveSynchronizationConfiguration({ productionUrl, uploadSecret }) {
  const settings = {
    productionUrl: normalizeUrl(productionUrl),
    uploadSecret: validateSecret(uploadSecret),
    createdAt: (await readStoredConfiguration())?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await storeConfiguration(settings);
  return resolveSynchronizationConfiguration();
}

export async function deleteSynchronizationConfiguration() {
  await rm(CONFIGURATION_FILE(), { force: true });
}

export async function publicSynchronizationConfiguration({ reveal = false } = {}) {
  const runtime = await initializeSynchronizationConfiguration();
  return {
    productionUrl: runtime.productionUrl,
    secretConfigured: Boolean(runtime.uploadSecret),
    source: runtime.source,
    secretSuffix: runtime.uploadSecret ? runtime.uploadSecret.slice(-4) : '',
    secret: reveal ? runtime.uploadSecret : undefined,
    qrDataUrl: reveal ? await QRCode.toDataURL(runtime.uploadSecret, { errorCorrectionLevel: 'M', margin: 1, width: 220 }) : undefined,
  };
}

const request = (url, method, { headers = {}, body = null } = {}) => new Promise((resolve, reject) => {
  const target = new URL(url);
  const transport = target.protocol === 'https:' ? https : http;
  const payload = body == null ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const outgoing = transport.request({
    hostname: target.hostname,
    port: target.port,
    path: `${target.pathname}${target.search}`,
    method,
    headers: {
      ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': String(payload.length) } : {}),
      ...headers,
    },
    timeout: 15000,
  }, (response) => {
    const chunks = [];
    response.on('data', (chunk) => chunks.push(chunk));
    response.on('end', () => {
      let data;
      try { data = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { data = {}; }
      resolve({ status: response.statusCode, data });
    });
  });
  outgoing.once('error', reject);
  outgoing.end(payload || undefined);
});

export async function testSynchronizationConnection() {
  const runtime = await resolveSynchronizationConfiguration();
  if (!runtime.productionUrl || !runtime.uploadSecret) {
    throw new SynchronizationConfigurationError(
      'Configurazione sincronizzazione incompleta.',
      503,
      'SYNC_CONFIGURATION_INCOMPLETE',
    );
  }
  const base = runtime.productionUrl.replace(/\/$/, '');
  const secretHeaders = { 'X-DevOps-Upload-Secret': runtime.uploadSecret };
  let health;
  try {
    health = await request(`${base}/api/health`, 'GET');
  } catch (error) {
    throw new SynchronizationConfigurationError(
      `Server non raggiungibile: ${error.message}`,
      502,
      'SYNC_REMOTE_UNREACHABLE',
    );
  }
  const ticket = await request(`${base}/api/devops/upload-ticket`, 'POST', {
    headers: secretHeaders,
    body: {},
  });
  const upload = await request(`${base}/api/devops/upload-package`, 'POST', {
    headers: secretHeaders,
  });
  const ticketCredentialRejected = ticket.status === 403
    && ticket.data.message === 'Credenziali pubblicazione non valide.';
  const authenticated = ticket.status !== 404 && !ticketCredentialRejected && ticket.status !== 401;
  const packageReachable = upload.status !== 404 && upload.data.message !== 'Credenziali pubblicazione non valide.';
  const healthReachable = [200, 401, 403, 404, 422, 503].includes(health.status);
  return {
    reachable: healthReachable,
    authenticated,
    configured: authenticated && runtime.productionUrl && runtime.uploadSecret,
    productionUrl: runtime.productionUrl,
    health: { reachable: health.status !== 404, status: health.status },
    uploadTicket: { reachable: ticket.status !== 404, authenticated, status: ticket.status },
    uploadPackage: { reachable: upload.status !== 404, authenticated: packageReachable, status: upload.status },
    synchronizationAvailable: authenticated && packageReachable && ticket.status !== 404 && upload.status !== 404,
  };
}

