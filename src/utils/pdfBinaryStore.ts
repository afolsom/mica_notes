const DB_NAME = 'mica_notes_pdf_blobs_v1';
const DB_VERSION = 1;
const STORE_NAME = 'pdf_bytes';

const memoryCache = new Map<string, Uint8Array>();

let dbPromise: Promise<IDBDatabase> | null = null;

function openPdfDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open PDF IndexedDB store'));
    };
  });
  return dbPromise;
}

async function idbGet(key: string): Promise<Uint8Array | null> {
  try {
    const db = await openPdfDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => {
        const res = req.result;
        if (res instanceof Uint8Array) {
          resolve(res);
        } else if (res instanceof ArrayBuffer) {
          resolve(new Uint8Array(res));
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function idbSet(
  key: string,
  bytes: Uint8Array,
  alreadyCopied = false
): Promise<void> {
  try {
    const db = await openPdfDb();
    const copy = alreadyCopied ? bytes : bytes.slice();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(copy.buffer, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Gracefully keep in-memory cache even if IndexedDB is blocked
  }
}

async function idbDelete(key: string): Promise<void> {
  try {
    const db = await openPdfDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore delete failures
  }
}

export async function getCachedPdfBytes(fileId: string): Promise<Uint8Array | null> {
  const mem = memoryCache.get(fileId);
  if (mem) return mem;
  const persisted = await idbGet(fileId);
  if (persisted) {
    memoryCache.set(fileId, persisted);
    return persisted;
  }
  return null;
}

export async function setPdfBytes(fileId: string, bytes: Uint8Array): Promise<void> {
  const copy = bytes.slice();
  memoryCache.set(fileId, copy);
  await idbSet(fileId, copy, true);
}

export async function deletePdfBytes(fileId: string): Promise<void> {
  memoryCache.delete(fileId);
  await idbDelete(fileId);
}

export async function deletePdfBytesByPrefix(prefix: string): Promise<void> {
  const folderExact = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  const normalizedPrefix = `${folderExact}/`;
  const matches = (k: string) => k === folderExact || k.startsWith(normalizedPrefix);

  const keysToDelete: string[] = [];
  for (const key of memoryCache.keys()) {
    if (matches(key)) {
      keysToDelete.push(key);
    }
  }
  keysToDelete.forEach((k) => memoryCache.delete(k));

  try {
    const db = await openPdfDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          if (matches(String(cursor.key))) {
            cursor.delete();
          }
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function movePdfBytes(
  oldId: string,
  newId: string,
  isFolder: boolean
): Promise<void> {
  if (oldId === newId) return;

  if (!isFolder) {
    const bytes = await getCachedPdfBytes(oldId);
    if (bytes) {
      await setPdfBytes(newId, bytes);
      await deletePdfBytes(oldId);
    }
    return;
  }

  const oldPrefix = `${oldId}/`;
  const entriesToMove: Array<[string, Uint8Array]> = [];

  for (const [k, v] of memoryCache.entries()) {
    if (k.startsWith(oldPrefix)) {
      entriesToMove.push([k, v]);
    }
  }

  try {
    const db = await openPdfDb();
    const dbEntries = await new Promise<Array<[string, Uint8Array]>>((resolve) => {
      const found: Array<[string, Uint8Array]> = [];
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const k = String(cursor.key);
          if (k.startsWith(oldPrefix)) {
            const val = cursor.value;
            if (val instanceof Uint8Array) found.push([k, val]);
            else if (val instanceof ArrayBuffer) found.push([k, new Uint8Array(val)]);
          }
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve(found);
      tx.onerror = () => resolve(found);
    });
    const seen = new Set(entriesToMove.map(([k]) => k));
    for (const pair of dbEntries) {
      if (!seen.has(pair[0])) entriesToMove.push(pair);
    }
  } catch {
    // Ignore
  }

  const movedPairs: Array<[string, string, Uint8Array]> = entriesToMove.map(([oldKey, bytes]) => [
    oldKey,
    newId + oldKey.slice(oldId.length),
    bytes,
  ]);
  for (const [oldKey, nextKey, bytes] of movedPairs) {
    memoryCache.set(nextKey, bytes);
    memoryCache.delete(oldKey);
  }
  if (movedPairs.length === 0) return;

  try {
    const db = await openPdfDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const [oldKey, nextKey, bytes] of movedPairs) {
        store.put(bytes.buffer, nextKey);
        store.delete(oldKey);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Memory cache is already updated
  }
}

export async function copyPdfBytes(srcId: string, destId: string): Promise<boolean> {
  const bytes = await getCachedPdfBytes(srcId);
  if (!bytes) return false;
  await setPdfBytes(destId, bytes);
  return true;
}

export function clearPdfMemoryCache(): void {
  memoryCache.clear();
}

export function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Loads PDF bytes with full fallback chain:
 * 1. In-memory cache / IndexedDB (preserves user edits & highlights across reloads)
 * 2. Electron desktop binary IPC (when attached to local folder)
 * 3. Bundled binaryUrl asset fetch (e.g. starter SCOTUS PDF)
 */
export async function resolvePdfBytes(
  fileId: string,
  options?: {
    binaryUrl?: string;
    isElectron?: boolean;
    skipCache?: boolean;
  }
): Promise<Uint8Array | null> {
  if (!options?.skipCache) {
    const cached = await getCachedPdfBytes(fileId);
    if (cached && cached.byteLength > 0) return cached;
  }

  if (options?.isElectron && window.micaDesktop?.readBinaryFile) {
    try {
      const b64 = await window.micaDesktop.readBinaryFile(fileId);
      if (b64) {
        const bytes = base64ToUint8(b64);
        await setPdfBytes(fileId, bytes);
        return bytes;
      }
    } catch {
      // Fall through to binaryUrl if available
    }
  }

  if (options?.binaryUrl) {
    try {
      const res = await fetch(options.binaryUrl);
      if (res.ok) {
        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        await setPdfBytes(fileId, bytes);
        return bytes;
      }
    } catch {
      return null;
    }
  }

  return null;
}
