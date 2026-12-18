(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Punto de control de descargas en IndexedDB para no perder lo recibido si
// falla el cierre o la página. Si IndexedDB no está disponible queda en memoria.

const { CHANNEL_BYTES } = Fluke.modules["data/channels.js"];
const { parseMetadata, prepareTable } = Fluke.modules["data/format.js"];

const DB_NAME = "fluke-analyzer-cache";
const DB_VERSION = 1;
const STORE_NAME = "checkpoints";
const CHECKPOINT_KEY = "current";

let memoryRecord = null;
let dbPromise = null;

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return null;
}

function normalizeRecord(record) {
  if (!record || typeof record !== "object" || !record.key) return null;
  const header = toBytes(record.header);
  const samples = toBytes(record.samples);
  if (!header || !samples) return null;
  return {
    key: String(record.key),
    ident: String(record.ident || ""),
    qsTotal: Number(record.qsTotal) || 0,
    setup: Array.isArray(record.setup) ? record.setup.map(String) : [],
    header,
    expected: Number(record.expected) || 0,
    received: Number(record.received) || samples.length,
    blocks: Number(record.blocks) || 0,
    complete: Boolean(record.complete),
    updatedAt: Number(record.updatedAt) || Date.now(),
    samples,
  };
}

function openDatabase() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      let request;
      try {
        request = indexedDB.open(DB_NAME, DB_VERSION);
      } catch {
        resolve(null);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
  }
  return dbPromise;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function sessionKey({ ident = "", setup = [], qsTotal = 0 } = {}) {
  const setupText = Array.isArray(setup) ? setup.join("\n") : String(setup || "");
  return `${String(ident).trim()}|${Number(qsTotal) || 0}|${setupText}`;
}

// Reconstruye el resultado descargado a partir de un punto de control completo.
function resultFromCheckpoint(record) {
  if (!record?.complete) return null;
  const header = toBytes(record.header);
  const samples = toBytes(record.samples);
  if (!header || !samples) return null;
  const meta = parseMetadata(header);
  const expected = (Number(meta.intervals) || 0) * (Number(meta.channels) || 0) * CHANNEL_BYTES;
  if (!(expected > 0) || samples.length < expected) return null;
  const trimmed = samples.length === expected ? samples : samples.slice(0, expected);
  const table = prepareTable(meta, trimmed);
  if (!table.intervals) return null;
  return {
    samples: trimmed,
    expected,
    table,
    incomplete: false,
    needsAbort: false,
    fromCache: true,
    blocks: Number(record.blocks) || 0,
  };
}

async function loadCheckpoint() {
  if (memoryRecord) return memoryRecord;
  const db = await openDatabase();
  if (!db) return null;
  try {
    const tx = db.transaction(STORE_NAME, "readonly");
    const value = await requestResult(tx.objectStore(STORE_NAME).get(CHECKPOINT_KEY));
    const record = normalizeRecord(value);
    if (record) memoryRecord = record;
    return record;
  } catch {
    return null;
  }
}

async function saveCheckpoint(record) {
  const normalized = normalizeRecord(record);
  if (!normalized) return false;
  // La copia en memoria garantiza la recuperación aunque IndexedDB falle.
  memoryRecord = normalized;
  const db = await openDatabase();
  if (!db) return false;
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      tx.objectStore(STORE_NAME).put(normalized, CHECKPOINT_KEY);
    });
    return true;
  } catch {
    return false;
  }
}

async function clearCheckpoint() {
  memoryRecord = null;
  const db = await openDatabase();
  if (!db) return;
  try {
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
      tx.objectStore(STORE_NAME).delete(CHECKPOINT_KEY);
    });
  } catch {
    // La caché en memoria ya quedó limpia.
  }
}

function createMemoryCheckpointStore() {
  let record = null;
  return {
    async load() {
      return record;
    },
    async save(next) {
      record = normalizeRecord(next);
      return Boolean(record);
    },
    async clear() {
      record = null;
    },
  };
}

const defaultCheckpointStore = {
  load: loadCheckpoint,
  save: saveCheckpoint,
  clear: clearCheckpoint,
};
  Fluke.modules["data/checkpoint.js"] = { sessionKey, resultFromCheckpoint, loadCheckpoint, saveCheckpoint, clearCheckpoint, createMemoryCheckpointStore, defaultCheckpointStore };
})(window);
