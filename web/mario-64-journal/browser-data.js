// Shared code for pages that keep data in the browser (ADR 0005, skill browser-data): this device's identity and the
// backup helpers every page needs. It has no page state and never touches storage on its own: a page passes in its storage
// and key prefix, so each page's data stays its own.
// This is the reference copy. Each page carries its own so it can move to a site of its own (ADR 0002); the copies are made
// by `node skill/browser-data/scripts/sync-copies.mjs` (add --check to only look) and a test fails when one is out of date.
// A page that imports modules keeps this whole file as `browser-data.js`; a page with an inline script holds the lines between
// the begin and end markers.
// browser-data:begin
const DEVICE_LABEL_MAX = 40;
const DEVICE_SLUG_MAX = 16;
const DEVICE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A random version 4 UUID, lower case. @param {any} [c] a Crypto, for tests */
function newDeviceId(c = globalThis.crypto) {
  if (c && typeof c.randomUUID === "function") {
    const u = String(c.randomUUID()).toLowerCase();
    if (DEVICE_ID_RE.test(u)) return u;
  }
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The device id if `v` is a version 4 UUID, else undefined. Used for ids read from a file. @param {any} v */
function cleanDeviceId(v) {
  const s = typeof v === "string" ? v.toLowerCase() : "";
  return DEVICE_ID_RE.test(s) ? s : undefined;
}

/** A label people type: control characters become spaces, runs of spaces collapse, at most 40 characters. @param {any} v */
function cleanDeviceLabel(v) {
  if (typeof v !== "string") return "";
  const s = v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim();
  return Array.from(s).slice(0, DEVICE_LABEL_MAX).join("").trim();
}

/**
 * The device as this page knows it, made once per page load. The id is a random UUID kept under `<prefix>deviceId`;
 * it is made on first use and never taken from a backup file. With storage blocked it lasts until the page closes.
 * @param {{ getItem(k: string): string | null, setItem(k: string, v: string): void } | null | undefined} store
 * @param {string} prefix the page's key prefix, such as "pounce:" @param {any} [c] a Crypto, for tests
 * @returns {{ id: string, label: string }}
 */
function loadDevice(store, prefix, c) {
  let id;
  let label = "";
  try {
    id = store ? store.getItem(prefix + "deviceId") : null;
    if (typeof id !== "string" || !DEVICE_ID_RE.test(id)) {
      id = newDeviceId(c);
      if (store) store.setItem(prefix + "deviceId", id);
    }
  } catch {
    id = id && DEVICE_ID_RE.test(id) ? id : newDeviceId(c);
  }
  try {
    label = cleanDeviceLabel(store ? store.getItem(prefix + "deviceLabel") : "");
  } catch {
    /* storage blocked: no label */
  }
  return { id, label };
}

/**
 * Clean and keep the label; an empty one removes it. Returns what was kept.
 * @param {{ setItem(k: string, v: string): void, removeItem(k: string): void } | null | undefined} store
 * @param {string} prefix @param {{ id: string, label: string }} device @param {any} value
 */
function saveDeviceLabel(store, prefix, device, value) {
  device.label = cleanDeviceLabel(value);
  try {
    if (store) {
      if (device.label) store.setItem(prefix + "deviceLabel", device.label);
      else store.removeItem(prefix + "deviceLabel");
    }
  } catch {
    /* storage blocked: the label lasts until the page closes */
  }
  return device.label;
}

/** The `device` member of an export file. @param {{ id: string, label: string }} d */
function deviceInfo(d) {
  return d.label ? { id: d.id, label: d.label } : { id: d.id };
}

/** The file name part for a device: its label as lower case letters, digits and single hyphens (16 at most), else the first 6 characters of its id. @param {{ id: string, label: string }} d */
function deviceSlug(d) {
  const s = d.label
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, DEVICE_SLUG_MAX)
    .replace(/-+$/, "");
  return s || d.id.slice(0, 6);
}

/** `<app>-backup-YYYY-MM-DD-<device>.json`. @param {string} app @param {string} date YYYY-MM-DD @param {{ id: string, label: string }} d */
function deviceBackupName(app, date, d) {
  return `${app}-backup-${date}-${deviceSlug(d)}.json`;
}
// ---- backup helpers ----

const BACKUP_WEEK_MS = 7 * 24 * 3600 * 1000;

/** Whether the weekly reminder shows: there is data, it is not snoozed, and the last full backup is missing or over 7 days old. @param {{ hasData: boolean, lastBackupAt: string | null, remindAfter: string | null, now: number }} o */
function backupDue({ hasData, lastBackupAt, remindAfter, now }) {
  if (!hasData) return false;
  if (remindAfter && now < Date.parse(remindAfter)) return false;
  const last = lastBackupAt ? Date.parse(lastBackupAt) : NaN;
  return !Number.isFinite(last) || now - last > BACKUP_WEEK_MS;
}

/** "never", "today", "1 day ago", "9 days ago". @param {string | null | undefined} iso @param {number} now */
function backupAgo(iso, now) {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "never";
  const days = Math.floor((now - t) / 86400000);
  return days <= 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`;
}

/** The last backup as shown beside the export button: the time and how long ago, or "never". @param {string | null | undefined} iso @param {number} now */
function backupLastText(iso, now) {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? `${new Date(t).toLocaleString()} (${backupAgo(iso, now)})` : "never";
}

/** The time "Remind me tomorrow" stores, as an ISO string. @param {number} now */
function backupRemindAfter(now) {
  return new Date(now + 86400000).toISOString();
}

/**
 * Why a parsed backup file cannot be imported, or "" if it can. Nothing is written by this function.
 * `legacy`: a file with no `app` (from before backups were labelled) is accepted. `altVersion`: older keys that held the
 * version, such as "format" or "version", read when there is no `schema`.
 * @param {any} data @param {string} app @param {number} schema the newest schema this page reads
 * @param {{ label?: string, legacy?: boolean, altVersion?: string[] }} [opts]
 */
function backupProblem(data, app, schema, opts = {}) {
  const notOurs = `That is not a ${opts.label || app} backup.`;
  if (!data || typeof data !== "object") return notOurs;
  if (Array.isArray(data) || data.app === undefined) return opts.legacy ? "" : notOurs;
  if (data.app !== app) return notOurs;
  let version = data.schema;
  for (const k of opts.altVersion || []) if (version === undefined) version = data[k];
  if (!Number.isInteger(version) || version < 1) return "That backup has no version number.";
  if (version > schema) return "That backup is from a newer version of this page. Reload and try again.";
  return "";
}

/**
 * Merge incoming records into saved ones by `id`. A saved record is kept unless `preferIncoming(incoming, saved)` says the
 * incoming one should replace it, so importing the same file twice changes nothing and nothing is ever removed. Order is
 * kept: saved records first, new ones after.
 * @template {{ id: string }} T
 * @param {T[]} saved @param {T[]} incoming @param {(incoming: T, saved: T) => boolean} [preferIncoming]
 * @returns {{ items: T[], added: number, replaced: number, kept: number }}
 */
function mergeById(saved, incoming, preferIncoming) {
  const items = [...saved];
  const at = new Map(items.map((r, i) => [r.id, i]));
  let added = 0, replaced = 0, kept = 0;
  for (const r of incoming) {
    const i = at.get(r.id);
    if (i === undefined) {
      at.set(r.id, items.push(r) - 1);
      added++;
    } else if (preferIncoming && preferIncoming(r, items[i])) {
      items[i] = r;
      replaced++;
    } else kept++;
  }
  return { items, added, replaced, kept };
}

/**
 * Hand a backup to the person: the share sheet where the browser shares files (phones), else a download. Resolves "shared",
 * "saved" or "cancelled" (they dismissed the share sheet). Only "shared" and "saved" count as a completed backup. Pass
 * `{ share: false }` to always download. `env` is for tests.
 * @param {string} name @param {string} text
 * @param {{ share?: boolean, env?: { navigator?: any, document?: any, File?: any, Blob?: any, URL?: any } }} [opts]
 * @returns {Promise<"shared" | "saved" | "cancelled">}
 */
async function saveBackupFile(name, text, opts = {}) {
  const env = opts.env || {};
  const nav = env.navigator || globalThis.navigator;
  const doc = env.document || globalThis.document;
  const FileCtor = env.File || globalThis.File;
  const BlobCtor = env.Blob || globalThis.Blob;
  const urls = env.URL || globalThis.URL;
  if (opts.share !== false) {
    try {
      const file = new FileCtor([text], name, { type: "application/json" });
      if (nav && nav.canShare && nav.canShare({ files: [file] })) {
        await nav.share({ files: [file], title: name });
        return "shared";
      }
    } catch (e) {
      if (e && /** @type {any} */ (e).name === "AbortError") return "cancelled";
      /* anything else: fall back to a download */
    }
  }
  const url = urls.createObjectURL(new BlobCtor([text], { type: "application/json" }));
  const a = doc.createElement("a");
  a.href = url;
  a.download = name;
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => urls.revokeObjectURL(url), 1000);
  return "saved";
}
// browser-data:end
export {
  BACKUP_WEEK_MS, DEVICE_LABEL_MAX, DEVICE_SLUG_MAX, backupAgo, backupDue, backupLastText, backupProblem, backupRemindAfter, cleanDeviceId, cleanDeviceLabel,
  deviceBackupName, deviceInfo, deviceSlug, loadDevice, mergeById, newDeviceId, saveBackupFile, saveDeviceLabel,
};
