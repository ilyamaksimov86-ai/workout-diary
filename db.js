import { createEmptyDataset } from './engine.js';

const DB_NAME = 'WorkoutDiaryDB';
const DB_VERSION = 1;

export const DEFAULT_SETTINGS = {
  theme: 'dark',
  unit: 'kg',
  ghRepo: '',
  ghPath: 'data.json',
  ghToken: '',
  ghLastSyncAt: null,
  ghRemoteSha: '',
  localUpdatedAt: 0,
};

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains('kv')) {
        db.createObjectStore('kv', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txPromise(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export async function requestPersistence() {
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      return await navigator.storage.persist();
    }
  } catch {
    // ignore
  }
  return false;
}

export async function loadDataset() {
  const db = await openDB();
  const tx = db.transaction('kv', 'readonly');
  const row = await reqPromise(tx.objectStore('kv').get('dataset'));
  if (!row || !row.value) return createEmptyDataset();
  return row.value;
}

export async function saveDataset(dataset) {
  const db = await openDB();
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').put({ key: 'dataset', value: dataset });
  await txPromise(tx);
}

export async function loadDraft() {
  const db = await openDB();
  const tx = db.transaction('kv', 'readonly');
  const row = await reqPromise(tx.objectStore('kv').get('draft'));
  return row?.value || null;
}

export async function saveDraft(draft) {
  const db = await openDB();
  const tx = db.transaction('kv', 'readwrite');
  if (draft) {
    tx.objectStore('kv').put({ key: 'draft', value: draft });
  } else {
    tx.objectStore('kv').delete('draft');
  }
  await txPromise(tx);
}

export async function getSettings() {
  const db = await openDB();
  const tx = db.transaction('settings', 'readonly');
  const rows = await reqPromise(tx.objectStore('settings').getAll());
  const map = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    map[row.key] = row.value;
  }
  return map;
}

export async function setSetting(key, value) {
  const db = await openDB();
  const tx = db.transaction('settings', 'readwrite');
  tx.objectStore('settings').put({ key, value });
  await txPromise(tx);
}

export async function clearAllLocalData() {
  const db = await openDB();
  const tx = db.transaction(['kv', 'settings'], 'readwrite');
  tx.objectStore('kv').clear();
  await txPromise(tx);
}
