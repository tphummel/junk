// Browser storage (ADR 0005): small settings in localStorage, the journal's records in IndexedDB. Every call survives blocked
// storage, so the page still loads. Reference copy: skill/new-show-journal/template/storage.js; never edit a show's copy.
import { APP, normalizeMeta, normalizeNote, normalizeViewing } from "./logic.js";

const lsKey = (k) => `${APP}:${k}`;
/** localStorage with the page's own keys (the `<app>:` prefix is added by callers that need it): the shape loadDevice expects. */
export const lsStore = {
  /** @param {string} k */
  getItem(k) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  /** @param {string} k @param {string} v */
  setItem(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* storage blocked: the page still works */
    }
  },
  /** @param {string} k */
  removeItem(k) {
    try {
      localStorage.removeItem(k);
    } catch {
      /* storage blocked */
    }
  },
};
export const PREFIX = `${APP}:`;
/** @param {string} k */
export const lsGet = (k) => lsStore.getItem(lsKey(k));
/** @param {string} k @param {string} v */
export const lsSet = (k, v) => lsStore.setItem(lsKey(k), v);

const STORES = /** @type {const} */ (["episodes", "viewings", "notes"]);

/** @type {Promise<IDBDatabase | null> | undefined} */
let opened;
const db = () =>
  (opened ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(`${APP}:db`, 1);
      req.onupgradeneeded = () => STORES.forEach((s) => req.result.createObjectStore(s, { keyPath: "id" }));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  }));

/** Run one request in its own transaction; undefined if storage is unavailable. @template T @param {typeof STORES[number]} store @param {"readonly" | "readwrite"} mode @param {(st: IDBObjectStore) => IDBRequest<T> | void} fn @returns {Promise<T | undefined>} */
async function run(store, mode, fn) {
  const d = await db();
  if (!d) return undefined;
  return new Promise((resolve) => {
    try {
      const tx = d.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = tx.onabort = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

/** @returns {Promise<import("./logic.js").Journal>} */
export async function loadJournal() {
  const rows = async (s) => (await run(s, "readonly", (st) => st.getAll())) ?? [];
  const ok = (list) => list.filter((r) => r !== null);
  return {
    metas: ok((await rows("episodes")).map(normalizeMeta)),
    viewings: ok((await rows("viewings")).map(normalizeViewing)),
    notes: ok((await rows("notes")).map(normalizeNote)),
  };
}
/** @param {typeof STORES[number]} store @param {{ id: string }[]} records */
export const saveRecords = (store, records) => (records.length ? run(store, "readwrite", (st) => void records.forEach((r) => st.put(r))) : Promise.resolve());
/** @param {import("./logic.js").Journal} j */
export async function saveJournal(j) {
  await saveRecords("episodes", j.metas);
  await saveRecords("viewings", j.viewings);
  await saveRecords("notes", j.notes);
}
export async function clearJournal() {
  for (const s of STORES) await run(s, "readwrite", (st) => st.clear());
}
/** Ask the browser to keep this data; a refusal is ignored. */
export function persist() {
  try {
    navigator.storage?.persist?.();
  } catch {
    /* ignore */
  }
}
