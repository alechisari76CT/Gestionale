import { api, eventStreamUrl, getToken } from './api';

const workspaceId = 'principale';
const ignoredPrefixes = ['gestionale-api-token', '__shared_'];
let stop = null;
let startGeneration = 0;

const isSyncedKey = (key) => key
  && !ignoredPrefixes.some((prefix) => key.startsWith(prefix))
  && !key.startsWith('__shared_');

export async function startSharedStorage(userId, isAdmin = false) {
  if (!userId || !getToken()) return;
  stopSharedStorage();
  const generation = ++startGeneration;
  if (!isAdmin) {
    ['cash-manual-costs', 'cash-transfers', 'cash-opening-balances', 'cash-satellite-transfer-index'].forEach((key) => {
      localStorage.removeItem(key);
      localStorage.removeItem(`__shared_${key}`);
    });
  }
  const { rows } = await api('/api/workspace');
  if (generation !== startGeneration) return;
  (rows || []).forEach((row) => localStorage.setItem(`__shared_${row.key}`, JSON.stringify({
    updatedAt: row.updated_at,
    value: row.value,
  })));
  (rows || []).forEach((row) => {
    if (row.value !== localStorage.getItem(row.key)) {
      localStorage.setItem(row.key, row.value);
      window.dispatchEvent(new StorageEvent('storage', { key: row.key, newValue: row.value }));
    }
  });

  const originalSetItem = Storage.prototype.setItem;
  const pending = new Map();
  const flush = async (key) => {
    const value = pending.get(key);
    pending.delete(key);
    if (value === undefined) return;
    try {
      const saved = await api(`/api/workspace/${encodeURIComponent(key)}`, {
        method: 'PUT',
        body: JSON.stringify({ value }),
      });
      originalSetItem.call(localStorage, `__shared_${key}`, JSON.stringify({ updatedAt: saved.updated_at, value }));
    } catch (saveError) {
      window.dispatchEvent(new CustomEvent('shared-storage-error', { detail: saveError }));
    }
  };
  Storage.prototype.setItem = function (key, value) {
    originalSetItem.call(this, key, value);
    if (this === localStorage && isSyncedKey(key)) {
      pending.set(key, String(value));
      clearTimeout(pending.get(`timer:${key}`));
      pending.set(`timer:${key}`, setTimeout(() => flush(key), 250));
    }
  };

  const source = new EventSource(eventStreamUrl());
  source.onmessage = (event) => {
      const row = JSON.parse(event.data);
      if (!row?.key) return;
      if (row.key === 'satellite-cash-updated') {
        window.dispatchEvent(new CustomEvent('satellite-cash-refresh'));
        return;
      }
      const marker = JSON.stringify({ updatedAt: row.updated_at, value: row.value });
      originalSetItem.call(localStorage, `__shared_${row.key}`, marker);
      if (localStorage.getItem(row.key) !== row.value) {
        originalSetItem.call(localStorage, row.key, row.value);
        window.dispatchEvent(new StorageEvent('storage', { key: row.key, newValue: row.value }));
      }
  };

  stop = () => {
    Storage.prototype.setItem = originalSetItem;
    pending.clear();
    source.close();
    stop = null;
  };
}

export function stopSharedStorage() {
  startGeneration += 1;
  stop?.();
}
