// Device identity for pages that keep data in the browser (ADR 0005, skill browser-data).
// This is the canonical copy. Each page carries its own, so any page can move to a site of its own (ADR 0002):
// a page that imports modules keeps this whole file as `device.js`; a page with an inline script pastes the lines
// between `device:begin` and `device:end`. api/browser-data-device.test.mjs fails when a page's copy drifts.
// device:begin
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
// device:end
export { DEVICE_LABEL_MAX, DEVICE_SLUG_MAX, newDeviceId, cleanDeviceId, cleanDeviceLabel, loadDevice, saveDeviceLabel, deviceInfo, deviceSlug, deviceBackupName };
