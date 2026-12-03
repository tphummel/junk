// Browser storage: small settings in localStorage, entries in IndexedDB (ADR 0011). Every call survives blocked storage.
import { APP, normalizeEntry } from "./logic.js";

const lsKey = (k) => `${APP}:${k}`;
/** @param {string} k */
export function lsGet(k) {
  try {
    return localStorage.getItem(lsKey(k));
  } catch {
    return null;
  }
}
/** @param {string} k @param {string} v */
export function lsSet(k, v) {
  try {
    localStorage.setItem(lsKey(k), v);
  } catch {
    /* storage blocked: the page still works */
  }
}

/** @type {Promise<IDBDatabase | null> | undefined} */
let opened;
const db = () =>
  (opened ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(`${APP}:db`, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("entries", { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  }));

/** Run one request in its own transaction; undefined if storage is unavailable. @template T @param {"readonly" | "readwrite"} mode @param {(st: IDBObjectStore) => IDBRequest<T> | void} fn @returns {Promise<T | undefined>} */
async function run(mode, fn) {
  const d = await db();
  if (!d) return undefined;
  return new Promise((resolve) => {
    try {
      const tx = d.transaction("entries", mode);
      const req = fn(tx.objectStore("entries"));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = tx.onabort = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

/** @returns {Promise<import("./logic.js").Entry[]>} */
export async function loadEntries() {
  const all = (await run("readonly", (st) => st.getAll())) ?? [];
  return /** @type {import("./logic.js").Entry[]} */ (all.map(normalizeEntry).filter(Boolean)).sort((a, b) => a.at - b.at);
}
/** @param {import("./logic.js").Entry[]} entries */
export const saveEntries = (entries) => run("readwrite", (st) => void entries.forEach((e) => st.put(e)));
export const clearEntries = () => run("readwrite", (st) => st.clear());
/** Ask the browser to keep this data; a refusal is ignored. */
export function persist() {
  try {
    navigator.storage?.persist?.();
  } catch {
    /* ignore */
  }
}
