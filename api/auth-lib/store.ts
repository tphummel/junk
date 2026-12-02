// All SQL for the auth tables (ADR 0012: the binding is shared, so other code goes through here).
import { MINUTE } from "./util.ts";

export const MAX_ACTIVE_PASSKEYS = 2;

export interface User {
  id: string;
  username: string;
  created_at: number;
}

export interface Passkey {
  id: string;
  user_id: string;
  public_key: string;
  counter: number;
  transports: string;
  aaguid: string;
  device_type: string;
  backed_up: number;
  nickname: string;
  created_at: number;
  last_used_at: number | null;
  deactivated_at: number | null;
}

export interface SessionRow {
  id_hash: string;
  user_id: string;
  method: string;
  created_at: number;
  last_seen_at: number;
  expires_at: number;
  unlocked_until: number;
  ip: string;
  user_agent: string;
  revoked_at: number | null;
  revoked_reason: string | null;
}

export interface AuthEvent {
  id: number;
  user_id: string | null;
  kind: string;
  detail: string;
  ip: string;
  user_agent: string;
  created_at: number;
}

export interface Challenge {
  id: string;
  kind: string;
  user_id: string | null;
  challenge: string;
  data: string;
  expires_at: number;
}

// ---- users ----

export const insertUserStmt = (db: D1Database, u: User) =>
  db.prepare("INSERT INTO auth_users (id, username, created_at) VALUES (?, ?, ?)").bind(u.id, u.username, u.created_at);

export const getUserByUsername = (db: D1Database, username: string) =>
  db.prepare("SELECT * FROM auth_users WHERE username = ?").bind(username).first<User>();

export const getUserById = (db: D1Database, id: string) =>
  db.prepare("SELECT * FROM auth_users WHERE id = ?").bind(id).first<User>();

// ---- passkeys ----

/** Inserts only while the user has fewer than MAX_ACTIVE_PASSKEYS active passkeys (checked in the statement). */
export const insertPasskeyStmt = (db: D1Database, p: Passkey) =>
  db
    .prepare(
      `INSERT INTO auth_passkeys (id, user_id, public_key, counter, transports, aaguid, device_type, backed_up, nickname, created_at, last_used_at, deactivated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM auth_passkeys WHERE user_id = ? AND deactivated_at IS NULL) < ${MAX_ACTIVE_PASSKEYS}`,
    )
    .bind(p.id, p.user_id, p.public_key, p.counter, p.transports, p.aaguid, p.device_type, p.backed_up, p.nickname, p.created_at, p.last_used_at, p.deactivated_at, p.user_id);

export async function insertPasskey(db: D1Database, p: Passkey): Promise<boolean> {
  const res = await insertPasskeyStmt(db, p).run();
  return (res.meta.changes ?? 0) > 0;
}

export async function listPasskeys(db: D1Database, userId: string): Promise<Passkey[]> {
  const res = await db.prepare("SELECT * FROM auth_passkeys WHERE user_id = ? ORDER BY created_at, id").bind(userId).all<Passkey>();
  return res.results;
}

export const getPasskey = (db: D1Database, id: string) =>
  db.prepare("SELECT * FROM auth_passkeys WHERE id = ?").bind(id).first<Passkey>();

export const touchPasskey = (db: D1Database, id: string, counter: number, now: number) =>
  db.prepare("UPDATE auth_passkeys SET counter = ?, last_used_at = ? WHERE id = ?").bind(counter, now, id).run();

/** Tombstones a passkey unless it is the user's last active one. Returns false if nothing changed. */
export async function deactivatePasskey(db: D1Database, userId: string, id: string, now: number): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE auth_passkeys SET deactivated_at = ?
       WHERE id = ? AND user_id = ? AND deactivated_at IS NULL
         AND (SELECT COUNT(*) FROM auth_passkeys WHERE user_id = ? AND deactivated_at IS NULL) > 1`,
    )
    .bind(now, id, userId, userId)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

export async function renamePasskey(db: D1Database, userId: string, id: string, nickname: string): Promise<boolean> {
  const res = await db.prepare("UPDATE auth_passkeys SET nickname = ? WHERE id = ? AND user_id = ?").bind(nickname, id, userId).run();
  return (res.meta.changes ?? 0) > 0;
}

// ---- challenges ----

export async function saveChallenge(db: D1Database, c: Challenge, now: number): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM auth_challenges WHERE expires_at < ?").bind(now),
    db
      .prepare("INSERT INTO auth_challenges (id, kind, user_id, challenge, data, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(c.id, c.kind, c.user_id, c.challenge, c.data, c.expires_at),
  ]);
}

/** One use only: the row is deleted whether or not the caller goes on to succeed. */
export async function consumeChallenge(db: D1Database, id: string, now: number): Promise<Challenge | null> {
  const row = await db.prepare("SELECT * FROM auth_challenges WHERE id = ?").bind(id).first<Challenge>();
  if (!row) return null;
  await db.prepare("DELETE FROM auth_challenges WHERE id = ?").bind(id).run();
  return row.expires_at >= now ? row : null;
}

// ---- sessions ----

export const insertSession = (db: D1Database, s: SessionRow) =>
  db
    .prepare(
      `INSERT INTO auth_sessions (id_hash, user_id, method, created_at, last_seen_at, expires_at, unlocked_until, ip, user_agent)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(s.id_hash, s.user_id, s.method, s.created_at, s.last_seen_at, s.expires_at, s.unlocked_until, s.ip, s.user_agent)
    .run();

export const getSession = (db: D1Database, idHash: string) =>
  db.prepare("SELECT * FROM auth_sessions WHERE id_hash = ?").bind(idHash).first<SessionRow>();

export const touchSession = (db: D1Database, idHash: string, now: number) =>
  db.prepare("UPDATE auth_sessions SET last_seen_at = ? WHERE id_hash = ?").bind(now, idHash).run();

export const unlockSession = (db: D1Database, idHash: string, until: number) =>
  db.prepare("UPDATE auth_sessions SET unlocked_until = ? WHERE id_hash = ?").bind(until, idHash).run();

export async function listActiveSessions(db: D1Database, userId: string, now: number, idleMs: number): Promise<SessionRow[]> {
  const res = await db
    .prepare(
      `SELECT * FROM auth_sessions
       WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? AND last_seen_at > ?
       ORDER BY created_at DESC`,
    )
    .bind(userId, now, now - idleMs)
    .all<SessionRow>();
  return res.results;
}

/** End one session, found by the first 16 characters of its hash. Returns its full hash, or null. */
export async function revokeSessionByPrefix(db: D1Database, userId: string, prefix: string, reason: string, now: number): Promise<string | null> {
  if (!/^[0-9a-f]{16}$/.test(prefix)) return null;
  const row = await db
    .prepare("SELECT id_hash FROM auth_sessions WHERE user_id = ? AND substr(id_hash, 1, 16) = ? AND revoked_at IS NULL")
    .bind(userId, prefix)
    .first<{ id_hash: string }>();
  if (!row) return null;
  await db.prepare("UPDATE auth_sessions SET revoked_at = ?, revoked_reason = ? WHERE id_hash = ?").bind(now, reason, row.id_hash).run();
  return row.id_hash;
}

export async function revokeAllSessions(db: D1Database, userId: string, reason: string, now: number): Promise<number> {
  const res = await db
    .prepare("UPDATE auth_sessions SET revoked_at = ?, revoked_reason = ? WHERE user_id = ? AND revoked_at IS NULL")
    .bind(now, reason, userId)
    .run();
  return res.meta.changes ?? 0;
}

export const revokeSessionByHash = (db: D1Database, idHash: string, reason: string, now: number) =>
  db.prepare("UPDATE auth_sessions SET revoked_at = ?, revoked_reason = ? WHERE id_hash = ? AND revoked_at IS NULL").bind(now, reason, idHash).run();

// ---- backup codes ----

/** Replaces every code the user has (used or not) with a new batch, atomically. */
export async function replaceBackupCodes(db: D1Database, userId: string, hashes: string[], now: number): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM auth_backup_codes WHERE user_id = ?").bind(userId),
    ...hashes.map((h) =>
      db.prepare("INSERT INTO auth_backup_codes (user_id, code_hash, batch, created_at) VALUES (?, ?, ?, ?)").bind(userId, h, now, now),
    ),
  ]);
}

export interface BackupCodeStatus {
  total: number;
  unused: number;
  used: number;
  generatedAt: number | null;
}

export async function backupCodeStatus(db: D1Database, userId: string): Promise<BackupCodeStatus> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS total, COALESCE(SUM(used_at IS NULL), 0) AS unused, MAX(created_at) AS generated_at
       FROM auth_backup_codes WHERE user_id = ?`,
    )
    .bind(userId)
    .first<{ total: number; unused: number; generated_at: number | null }>();
  const total = row?.total ?? 0;
  const unused = row?.unused ?? 0;
  return { total, unused, used: total - unused, generatedAt: row?.generated_at ?? null };
}

/** Marks a code used. True only for the one caller that wins the race. */
export async function consumeBackupCode(db: D1Database, userId: string, hash: string, now: number): Promise<boolean> {
  const res = await db
    .prepare("UPDATE auth_backup_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL")
    .bind(now, userId, hash)
    .run();
  return (res.meta.changes ?? 0) === 1;
}

// ---- events ----

export interface EventInput {
  userId: string | null;
  kind: string;
  detail?: string;
  ip: string;
  userAgent: string;
  now: number;
}

export const addEvent = (db: D1Database, e: EventInput) =>
  db
    .prepare("INSERT INTO auth_events (user_id, kind, detail, ip, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(e.userId, e.kind, e.detail ?? "", e.ip, e.userAgent, e.now)
    .run();

export async function listEvents(db: D1Database, userId: string, limit = 100): Promise<AuthEvent[]> {
  const res = await db.prepare("SELECT * FROM auth_events WHERE user_id = ? ORDER BY id DESC LIMIT ?").bind(userId, limit).all<AuthEvent>();
  return res.results;
}

export const LOCKOUT_WINDOW_MS = 15 * MINUTE;
export const MAX_FAILURES_PER_USER = 5;
export const MAX_FAILURES_PER_IP = 10;

/** True when too many failed logins were recorded for this user or IP in the last 15 minutes. */
export async function tooManyFailures(db: D1Database, userId: string | null, ip: string, now: number): Promise<boolean> {
  const since = now - LOCKOUT_WINDOW_MS;
  if (ip) {
    const r = await db
      .prepare("SELECT COUNT(*) AS n FROM auth_events WHERE kind = 'login_failed' AND ip = ? AND created_at >= ?")
      .bind(ip, since)
      .first<{ n: number }>();
    if ((r?.n ?? 0) >= MAX_FAILURES_PER_IP) return true;
  }
  if (userId) {
    const r = await db
      .prepare("SELECT COUNT(*) AS n FROM auth_events WHERE kind = 'login_failed' AND user_id = ? AND created_at >= ?")
      .bind(userId, since)
      .first<{ n: number }>();
    if ((r?.n ?? 0) >= MAX_FAILURES_PER_USER) return true;
  }
  return false;
}

// ---- account deletion ----

/** Removes the account and everything the auth tables hold for it, children first, in one atomic batch. */
export async function deleteAccount(db: D1Database, userId: string): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM auth_backup_codes WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM auth_sessions WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM auth_challenges WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM auth_events WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM auth_passkeys WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM auth_users WHERE id = ?").bind(userId),
  ]);
}
