/** Device-local persistence. Clearing site data removes this library; this is not cloud backup. */
const DB_NAME = 'daywear-library';
const STORE = 'records';
type Packed = { version: 1; value: unknown; blobs: Record<string, Blob> };
const blobCache = new Map<string, Promise<Blob>>();
let database: Promise<IDBDatabase> | undefined;
function openDB() {
  if (!database) database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    let settled = false;
    const fail = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      database = undefined;
      reject(new Error('Saved wardrobe storage could not be opened. Close other Daywear tabs and reload.'));
    };
    const timeout = setTimeout(fail, 10000);
    request.onblocked = fail;
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => {
      if (settled) { request.result.close(); return; }
      settled = true;
      clearTimeout(timeout);
      request.result.onversionchange = () => { request.result.close(); database = undefined; };
      resolve(request.result);
    };
    request.onerror = fail;
  });
  return database;
}
export async function packLocalValue(value: unknown, readBlob = (url: string) => fetch(url).then(response => { if (!response.ok) throw new Error('Could not save image'); return response.blob(); })): Promise<Packed> {
  const blobs: Record<string, Blob> = {};
  const walk = async (item: unknown): Promise<unknown> => {
    if (typeof item === 'string' && item.startsWith('blob:')) {
      let pending = blobCache.get(item);
      if (!pending) { pending = readBlob(item); blobCache.set(item, pending); pending.finally(() => blobCache.delete(item)).catch(() => {}); }
      blobs[item] = await pending;
      return { __daywearBlob: item };
    }
    if (Array.isArray(item)) return Promise.all(item.map(walk));
    if (item && typeof item === 'object') return Object.fromEntries(await Promise.all(Object.entries(item).map(async ([key, entry]) => [key, await walk(entry)])));
    return item;
  };
  return { version: 1, value: await walk(value), blobs };
}
export function unpackLocalValue<T>(packed: Packed, createURL = (blob: Blob) => URL.createObjectURL(blob)): { value: T; urls: string[] } {
  const urls = new Map<string, string>();
  const walk = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === 'object') {
      const marker = (item as { __daywearBlob?: string }).__daywearBlob;
      if (marker) {
        if (!packed.blobs[marker]) throw new Error('A saved image is missing');
        if (!urls.has(marker)) urls.set(marker, createURL(packed.blobs[marker]));
        return urls.get(marker);
      }
      return Object.fromEntries(Object.entries(item).map(([key, entry]) => [key, walk(entry)]));
    }
    return item;
  };
  return { value: walk(packed.value) as T, urls: [...urls.values()] };
}
const queues = new Map<string, Promise<void>>();
export function saveLocalValue(key: string, value: unknown): Promise<void> {
  // Start capturing object URLs immediately, before a subsequent removal can revoke them.
  const packed = packLocalValue(value);
  packed.catch(() => {});
  const operation = (queues.get(key) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const record = await packed;
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).put(record, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  });
  queues.set(key, operation);
  return operation;
}
export async function loadLocalValue<T>(key: string): Promise<{ value: T; urls: string[] } | null> {
  await queues.get(key)?.catch(() => {});
  const db = await openDB();
  const record = await new Promise<Packed | undefined>((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return record?.version === 1 ? unpackLocalValue<T>(record) : null;
}
