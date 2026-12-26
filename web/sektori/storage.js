// Browser storage: games in IndexedDB, small settings in localStorage (ADR 0005). Every call survives blocked storage.
import { APP } from "./logic.js";

export const PREFIX = `${APP}:`;

/** localStorage, or null when the browser blocks it; nothing is then kept after the page closes. */
export let ls = null;
try {
  ls = localStorage;
} catch {
  /* blocked */
}
/** @param {string} k */
export const lsGet = (k) => {
  try {
    return ls ? ls.getItem(PREFIX + k) : null;
  } catch {
    return null;
  }
};
/** @param {string} k @param {string} v */
export const lsSet = (k, v) => {
  try {
    if (ls) ls.setItem(PREFIX + k, v);
  } catch {
    /* ignore */
  }
};

/** @type {Promise<IDBDatabase | null> | undefined} */
let opened;
const db = () =>
  (opened ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(`${APP}:db`, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("runs", { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  }));

/**
 * Run changes in one transaction. Each is ["put", run], ["delete", id] or ["clear"]. Resolves false if storage is unavailable.
 * @param {(["put", any] | ["delete", string] | ["clear"])[]} changes
 */
export async function write(changes) {
  const d = await db();
  if (!d) return false;
  return new Promise((resolve) => {
    try {
      const tx = d.transaction("runs", "readwrite");
      const st = tx.objectStore("runs");
      for (const [op, arg] of changes) {
        if (op === "put") st.put(arg);
        else if (op === "delete") st.delete(arg);
        else st.clear();
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

/** @returns {Promise<any[]>} */
export async function readAll() {
  const d = await db();
  if (!d) return [];
  return new Promise((resolve) => {
    try {
      const req = d.transaction("runs", "readonly").objectStore("runs").getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

/** Ask the browser to keep this data; a refusal is ignored. */
export function persist() {
  try {
    navigator.storage?.persist?.();
  } catch {
    /* ignore */
  }
}
