/** The last opened logs, kept in this browser (IndexedDB) so they can be opened again without finding the file. */
import type { Flight } from '../model/flight';

export interface RecentInfo {
  id: string;
  name: string;
  size: number;
  openedAt: number;
  flights: number;
  craft?: string;
  date?: string | null;
  duration?: number;
  distance?: number | null;
}
interface Row extends RecentInfo {
  file: Blob;
}

const MAX_FILES = 8;
const MAX_BYTES = 400e6;
const STORE = 'logs';

/** Which entries to delete so the newest ones fit within the limits. `rows` in any order. */
export function overflow(rows: Pick<RecentInfo, 'id' | 'size' | 'openedAt'>[], maxFiles = MAX_FILES, maxBytes = MAX_BYTES): string[] {
  let bytes = 0;
  return [...rows]
    .sort((a, b) => b.openedAt - a.openedAt)
    .filter((r, i) => (bytes += r.size) > maxBytes || i >= maxFiles)
    .map((r) => r.id);
}

export const fileId = (f: File) => `${f.name}|${f.size}|${f.lastModified}`;

function open(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    const r = indexedDB.open('fpv-flightlogg', 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((ok, fail) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => ok(req ? req.result : undefined);
      tx.onerror = tx.onabort = () => fail(tx.error);
    });
  } finally {
    db.close();
  }
}

/** Every function resolves without throwing: when storage is blocked or full, the list is simply empty. */
export const recent = {
  async list(): Promise<RecentInfo[]> {
    try {
      const rows = (await run<Row[]>('readonly', (s) => s.getAll() as IDBRequest<Row[]>)) ?? [];
      return rows.map(({ file: _file, ...info }) => info).sort((a, b) => b.openedAt - a.openedAt);
    } catch {
      return [];
    }
  },
  async add(file: File, flights: number) {
    if (file.size > MAX_BYTES) return;
    try {
      const id = fileId(file);
      const old = await run<Row>('readonly', (s) => s.get(id) as IDBRequest<Row>);
      await run('readwrite', (s) => void s.put({ ...old, id, name: file.name, size: file.size, openedAt: Date.now(), flights, file } satisfies Row));
      const drop = overflow(await recent.list());
      if (drop.length) await run('readwrite', (s) => drop.forEach((d) => s.delete(d)));
    } catch {
      /* full or blocked */
    }
  },
  /** Fill in what is known once a flight is decoded. For files with several flights, the longest one counts. */
  async describe(id: string, f: Flight) {
    try {
      const row = await run<Row>('readonly', (s) => s.get(id) as IDBRequest<Row>);
      if (!row || (row.duration ?? 0) > f.duration) return;
      await run(
        'readwrite',
        (s) => void s.put({ ...row, craft: f.craftName, date: f.startDatetime, duration: f.duration, distance: f.summary.distance } satisfies Row),
      );
    } catch {
      /* ignore */
    }
  },
  async file(id: string): Promise<File | null> {
    try {
      const row = await run<Row>('readonly', (s) => s.get(id) as IDBRequest<Row>);
      return row ? new File([row.file], row.name, { lastModified: Number(id.split('|').pop()) || 0 }) : null;
    } catch {
      return null;
    }
  },
  remove: (id: string) => run('readwrite', (s) => void s.delete(id)).catch(() => {}),
  clear: () => run('readwrite', (s) => void s.clear()).catch(() => {}),
};
