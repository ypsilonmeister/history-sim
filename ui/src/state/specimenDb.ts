/**
 * 発生型の標本の保存先（IndexedDB）。使えない環境ではメモリへ退避し、isPersistent() で知らせる。
 * 台本型の標本（localStorage の history-sim.specimens）とは別。
 */
import { INCIDENT_SPECIMEN_SCHEMA, type IncidentSpecimen } from './specimens.ts';

const DB_NAME = 'history-sim-viewer';
const STORE = 'specimens';

const memory = new Map<string, IncidentSpecimen>();
let persistent = true;
let opening: Promise<IDBDatabase | null> | null = null;

/** false の間は、ページを閉じると消える標本がある（または保存先が使えない）。 */
export const isPersistent = () => persistent && memory.size === 0;

function open(): Promise<IDBDatabase | null> {
  opening ??= new Promise<IDBDatabase | null>((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('savedAt', 'savedAt');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

async function withStore<T>(
  mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest, fallback: () => T,
): Promise<T> {
  const db = await open();
  if (db) {
    try {
      const result = await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const request = work(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      });
      persistent = true;
      return result;
    } catch {
      // 容量超過などはメモリへ退避する
    }
  }
  persistent = false;
  return fallback();
}

/** 新しい順。 */
export async function listSpecimens(): Promise<IncidentSpecimen[]> {
  const stored = await withStore<IncidentSpecimen[]>('readonly', (s) => s.getAll(), () => []);
  const all = new Map([...stored, ...memory.values()].map((s) => [s.id, s]));
  return [...all.values()].filter((s) => s.schemaVersion === INCIDENT_SPECIMEN_SCHEMA)
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

/** この標本が IndexedDB に届いたら true、メモリへの一時保存なら false。 */
export async function saveSpecimen(record: IncidentSpecimen): Promise<boolean> {
  await withStore<unknown>('readwrite', (s) => s.put(record), () => memory.set(record.id, record));
  return !memory.has(record.id);
}

export async function deleteSpecimen(id: string): Promise<void> {
  memory.delete(id);
  await withStore<unknown>('readwrite', (s) => s.delete(id), () => undefined);
}

export async function clearSpecimens(): Promise<void> {
  memory.clear();
  await withStore<unknown>('readwrite', (s) => s.clear(), () => undefined);
}
