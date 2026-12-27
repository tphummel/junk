// Metroid 3: durable browser storage.
//
// Games live in IndexedDB (one record per game) and the page asks the browser for persistent
// storage so it is not evicted under disk pressure. If IndexedDB is unavailable (some private
// windows) it falls back to localStorage, and the UI says so via `store.kind`.

const DB_NAME = "metroid-3";
const DB_VERSION = 1;
const LS_PREFIX = "metroid-3:";

/** @typedef {import("./engine.js").Game} Game */

/**
 * @typedef {{
 *   kind: "indexeddb" | "localstorage" | "memory",
 *   all(): Promise<Game[]>,
 *   put(game: Game): Promise<void>,
 *   remove(id: string): Promise<void>,
 *   getMeta(key: string): Promise<any>,
 *   setMeta(key: string, value: any): Promise<void>,
 * }} Store
 */

/** @template T @param {IDBRequest<T>} req @returns {Promise<T>} */
const wrap = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

/** One attempt to open the database. @returns {Promise<IDBDatabase>} */
function openOnce() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("games", { keyPath: "id" });
      req.result.createObjectStore("meta");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
    req.onblocked = () => {
      /* another tab holds an older version; keep waiting, the attempt finishes when it lets go */
    };
  });
}

/**
 * iOS WebKit, mostly in installed home-screen apps, sometimes never answers an open (especially if the
 * page loads while hidden or pre-warmed), or fails once with a transient error. So: wait until the page
 * is visible, then start an attempt now and another every few seconds while the earlier ones stay
 * silent. The first to succeed wins and the spares are closed.
 * @param {(attempt: number) => void} [onProgress]
 * @returns {Promise<IDBDatabase>}
 */
export function openWithRetries(onProgress) {
  const MAX = 6;
  const SPACING_MS = 2500;
  return whenVisible().then(
    () =>
      new Promise((resolve, reject) => {
        let done = false;
        let started = 0;
        let pending = 0;
        let timer = 0;
        const attempt = () => {
          if (done) return;
          started++;
          pending++;
          onProgress?.(started);
          openOnce().then(
            (db) => {
              pending--;
              if (done) db.close();
              else {
                done = true;
                clearTimeout(timer);
                resolve(db);
              }
            },
            (err) => {
              pending--;
              if (done) return;
              if (started >= MAX) {
                if (pending === 0) {
                  done = true;
                  reject(err);
                }
                return;
              }
              clearTimeout(timer);
              timer = setTimeout(attempt, 400); // a quick error: try again soon
            },
          );
          if (started < MAX) timer = setTimeout(attempt, SPACING_MS);
        };
        attempt();
      }),
  );
}

/** Resolve when the page is visible (or after a while regardless). */
function whenVisible(maxMs = 10000) {
  return new Promise((resolve) => {
    if (typeof document === "undefined" || !document.hidden) return resolve(undefined);
    const t = setTimeout(done, maxMs);
    function done() {
      clearTimeout(t);
      document.removeEventListener("visibilitychange", onChange);
      resolve(undefined);
    }
    function onChange() {
      if (!document.hidden) done();
    }
    document.addEventListener("visibilitychange", onChange);
  });
}

/**
 * @param {(attempt: number) => void} [onProgress]
 * @returns {Promise<Store>}
 */
async function openIndexedDb(onProgress) {
  const db = await openWithRetries(onProgress);
  try {
    localStorage.setItem(LS_PREFIX + "usedIdb", "1"); // remember that this browser keeps games in IndexedDB
  } catch {
    /* no localStorage */
  }
  const os = (name, mode) => db.transaction(name, mode).objectStore(name);
  return {
    kind: "indexeddb",
    all: () => wrap(os("games", "readonly").getAll()),
    put: async (game) => void (await wrap(os("games", "readwrite").put(game))),
    remove: async (id) => void (await wrap(os("games", "readwrite").delete(id))),
    getMeta: (key) => wrap(os("meta", "readonly").get(key)),
    setMeta: async (key, value) => void (await wrap(os("meta", "readwrite").put(value, key))),
  };
}

/** @returns {Store} */
function openLocalStorage() {
  const read = (k, fallback) => {
    try {
      const v = localStorage.getItem(LS_PREFIX + k);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  };
  const write = (k, v) => localStorage.setItem(LS_PREFIX + k, JSON.stringify(v));
  localStorage.setItem(LS_PREFIX + "probe", "1");
  localStorage.removeItem(LS_PREFIX + "probe");
  return {
    kind: "localstorage",
    all: async () => read("games", []),
    put: async (game) => {
      const games = read("games", []).filter((g) => g.id !== game.id);
      games.push(game);
      write("games", games);
    },
    remove: async (id) => write("games", read("games", []).filter((g) => g.id !== id)),
    getMeta: async (k) => read("meta:" + k, undefined),
    setMeta: async (k, v) => write("meta:" + k, v),
  };
}

/** @returns {Store} */
function openMemory() {
  /** @type {Map<string, Game>} */
  const games = new Map();
  const meta = new Map();
  return {
    kind: "memory",
    all: async () => [...games.values()],
    put: async (g) => void games.set(g.id, g),
    remove: async (id) => void games.delete(id),
    getMeta: async (k) => meta.get(k),
    setMeta: async (k, v) => void meta.set(k, v),
  };
}

/**
 * Open the games store. IndexedDB is the real store. The localStorage and memory stores are only for a
 * browser that has no IndexedDB at all. They are never used because IndexedDB was slow or failed: that
 * would show an empty app while the real games sit untouched, and split the data in two.
 * @param {{ onProgress?: (attempt: number) => void }} [opts]
 * @returns {Promise<Store>}
 */
export async function openStore(opts = {}) {
  if (typeof indexedDB === "undefined") {
    try {
      return openLocalStorage();
    } catch {
      return openMemory();
    }
  }
  return openIndexedDb(opts.onProgress); // throws if it cannot be opened: the caller shows why
}

/**
 * Ask the browser not to evict this origin's storage.
 * @returns {Promise<"persisted" | "denied" | "unsupported">}
 */
export async function requestPersistence() {
  try {
    if (!navigator.storage?.persist) return "unsupported";
    if (await navigator.storage.persisted()) return "persisted";
    return (await navigator.storage.persist()) ? "persisted" : "denied";
  } catch {
    return "unsupported";
  }
}
