const DB_NAME = 'gestionale-invitation-archive';
const DB_VERSION = 2;
const STORE = 'backgrounds';
const DOCUMENTS_STORE = 'documents';
const SETTINGS_KEY = 'partyhouse-invitation-settings';
const MAX_EDGE = 1800;
const KEEP_ORIGINAL_BYTES = 600_000;

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE, { keyPath: 'id' });
      }
      if (!request.result.objectStoreNames.contains(DOCUMENTS_STORE)) {
        request.result.createObjectStore(DOCUMENTS_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function runTransaction(storeName, mode, run) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const output = run(transaction.objectStore(storeName));
    transaction.oncomplete = () => { db.close(); resolve(output?.result); };
    transaction.onerror = () => { db.close(); reject(transaction.error); };
    transaction.onabort = () => { db.close(); reject(transaction.error); };
  }));
}

let migrationDone = false;
async function migrateLegacyBackgrounds() {
  if (migrationDone) return;
  migrationDone = true;
  let settings = null;
  try { settings = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null'); } catch { settings = null; }
  const legacy = settings?.backgrounds;
  if (!Array.isArray(legacy) || !legacy.length) return;
  await runTransaction(STORE, 'readwrite', (store) => { legacy.forEach((item) => store.put(item)); });
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...settings, backgrounds: [] }));
}

export async function readArchivedBackgrounds() {
  try {
    await migrateLegacyBackgrounds();
    const items = await runTransaction(STORE, 'readonly', (store) => store.getAll());
    return (items || []).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  } catch {
    return [];
  }
}

export async function addArchivedBackgrounds(items) {
  await runTransaction(STORE, 'readwrite', (store) => { items.forEach((item) => store.put(item)); });
}

export async function removeArchivedBackgrounds(ids) {
  await runTransaction(STORE, 'readwrite', (store) => { ids.forEach((id) => store.delete(id)); });
}

export async function readInvitationDocuments() {
  try {
    const items = await runTransaction(DOCUMENTS_STORE, 'readonly', (store) => store.getAll());
    return (items || []).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  } catch {
    return [];
  }
}

// Upserts the invitation for an event: a new save replaces the previous one.
export async function saveInvitationDocument(invitationDocument) {
  const existing = await readInvitationDocuments();
  const current = existing.find((item) => item.eventId && item.eventId === invitationDocument.eventId);
  const entry = {
    ...invitationDocument,
    id: current?.id || randomUUID(),
    createdAt: current?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await runTransaction(DOCUMENTS_STORE, 'readwrite', (store) => store.put(entry));
  return entry;
}

export async function removeInvitationDocument(id) {
  await runTransaction(DOCUMENTS_STORE, 'readwrite', (store) => store.delete(id));
}

// Downscales oversized images to the invitation canvas scale so the archive and
// the saved projects stay compact.
export function imageFileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Lettura non riuscita: ${file.name}`));
    reader.onload = () => {
      const original = String(reader.result);
      const image = new window.Image();
      image.onerror = () => reject(new Error(`Immagine non valida: ${file.name}`));
      image.onload = () => {
        const longestEdge = Math.max(image.width, image.height);
        if (longestEdge <= MAX_EDGE && original.length <= KEEP_ORIGINAL_BYTES) return resolve(original);
        const scale = Math.min(1, MAX_EDGE / longestEdge);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(image.width * scale);
        canvas.height = Math.round(image.height * scale);
        const context = canvas.getContext('2d');
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.88));
      };
      image.src = original;
    };
    reader.readAsDataURL(file);
  });
}
import { randomUUID } from './uuid';
