// Backup files, merging and the weekly reminder for saved results (ADR 0005). Pure: no DOM and no storage, so it can be tested.
import { BACKUP_WEEK_MS, backupAgo, backupDue, backupProblem, deviceBackupName, deviceInfo, mergeById } from "./browser-data.js";
import { normalizeScore, withId } from "./scores.js";

export const APP = "tetris";
export const SCHEMA = 1;
export const WEEK_MS = BACKUP_WEEK_MS;
export { backupDue, backupAgo as ago };

/**
 * The backup file's contents. `device` is the device exporting; each result's own `deviceId` is the device it was played on.
 * @param {import("./scores.js").ScoreRecord[]} scores @param {{ id: string, label: string }} device @param {number} now
 */
export function buildBackup(scores, device, now) {
  return { app: APP, schema: SCHEMA, exportedAt: new Date(now).toISOString(), device: deviceInfo(device), settings: {}, scores: scores.map(withId) };
}

/** `tetris-backup-YYYY-MM-DD-<device>.json`. @param {number} now @param {{ id: string, label: string }} device */
export const backupFileName = (now, device) => deviceBackupName(APP, new Date(now).toISOString().slice(0, 10), device);

/**
 * Check a file's text before anything is written. Files saved by the earlier "Export saved scores" have `format: 1` where a
 * backup has `schema: 1`; both are version 1.
 * @param {string} text
 * @returns {{ ok: true, scores: import("./scores.js").ScoreRecord[], dropped: number } | { ok: false, error: string }}
 */
export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file is not valid JSON." };
  }
  const problem = backupProblem(data, APP, SCHEMA, { label: "Tetris", altVersion: ["format"] });
  if (problem) return { ok: false, error: problem };
  if (!Array.isArray(data.scores)) return { ok: false, error: "That backup has no results list." };
  const scores = data.scores.map(normalizeScore).filter(/** @param {any} s @returns {s is import("./scores.js").ScoreRecord} */ (s) => s !== null);
  return { ok: true, scores, dropped: data.scores.length - scores.length };
}

/**
 * Add the results this device does not have, matched by id. A result already here is never changed, so importing the same file
 * twice adds nothing. Nothing is ever removed.
 * @param {import("./scores.js").ScoreRecord[]} existing @param {import("./scores.js").ScoreRecord[]} incoming
 * @returns {{ scores: import("./scores.js").ScoreRecord[], added: number }}
 */
export function mergeScores(existing, incoming) {
  const { items, added } = mergeById(existing, incoming);
  return { scores: items.sort((a, b) => a.at - b.at), added };
}
