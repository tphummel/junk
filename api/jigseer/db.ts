// All SQL for puzzles that belong to an account (ADR 0007). Anyone with a puzzle's link can read and write its hits and
// settings (those functions take only the puzzle id); creating, listing, exporting and deleting puzzles take the owner's id
// first and put `user_id = ?` in every statement.
const P = "app_jigseer_puzzles";
const H = "app_jigseer_hits";

/** Puzzles one account may own. Past it, createPuzzle returns null and the route answers 429. */
export const MAX_PUZZLES_PER_USER = 20;
export const MAX_NAME = 100;

export interface Puzzle {
  id: string;
  name: string;
  total_pieces: number | null;
  notes: string | null;
  user_id: string | null;
  created_at: number;
  updated_at: number;
}

/** Creates a puzzle owned by `userId`, or returns null if they already own the maximum. */
export async function createPuzzle(
  db: D1Database,
  userId: string,
  id: string,
  name: string,
  totalPieces: number | null,
  now = Date.now(),
): Promise<Puzzle | null> {
  if ((await countOwned(db, userId)) >= MAX_PUZZLES_PER_USER) return null;
  const cleanName = name.trim().slice(0, MAX_NAME);
  await db
    .prepare(`INSERT INTO ${P} (id, name, total_pieces, notes, user_id, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?, ?)`)
    .bind(id, cleanName, totalPieces, userId, now, now)
    .run();
  return { id, name: cleanName, total_pieces: totalPieces, notes: null, user_id: userId, created_at: now, updated_at: now };
}

/** For anyone holding the link. The owner is deliberately not part of the lookup. */
export async function findPuzzle(db: D1Database, id: string): Promise<Puzzle | null> {
  return db.prepare(`SELECT * FROM ${P} WHERE id = ?`).bind(id).first<Puzzle>();
}

export async function isOwner(db: D1Database, userId: string, id: string): Promise<boolean> {
  const row = await db.prepare(`SELECT 1 AS ok FROM ${P} WHERE user_id = ? AND id = ?`).bind(userId, id).first();
  return row !== null;
}

export async function listOwned(db: D1Database, userId: string): Promise<Puzzle[]> {
  const { results } = await db
    .prepare(`SELECT * FROM ${P} WHERE user_id = ? ORDER BY created_at DESC, id ASC`)
    .bind(userId)
    .all<Puzzle>();
  return results;
}

export async function countOwned(db: D1Database, userId: string): Promise<number> {
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${P} WHERE user_id = ?`).bind(userId).first<{ n: number }>();
  return row?.n ?? 0;
}

/** Deletes the puzzle and its hits if `userId` owns it. False means it is not theirs or does not exist. */
export async function deleteOwned(db: D1Database, userId: string, id: string): Promise<boolean> {
  if (!(await isOwner(db, userId, id))) return false;
  await db.batch([
    db.prepare(`DELETE FROM ${H} WHERE puzzle_id IN (SELECT id FROM ${P} WHERE user_id = ? AND id = ?)`).bind(userId, id),
    db.prepare(`DELETE FROM ${P} WHERE user_id = ? AND id = ?`).bind(userId, id),
  ]);
  return true;
}

// ---- account data export and delete (registerUserData) ----

/**
 * The account's puzzles with their hits. Hit rows hold what the players entered; the IP address and user agent of those
 * players are about other people, so they are not exported.
 */
export async function exportForUser(db: D1Database, userId: string) {
  const puzzles = [];
  for (const p of await listOwned(db, userId)) {
    const { results } = await db
      .prepare(
        `SELECT player_name, connection_count, created_at, updated_at FROM ${H}
         WHERE puzzle_id IN (SELECT id FROM ${P} WHERE user_id = ? AND id = ?) ORDER BY created_at ASC, id ASC`,
      )
      .bind(userId, p.id)
      .all<{ player_name: string; connection_count: number; created_at: number; updated_at: number }>();
    puzzles.push({
      id: p.id,
      name: p.name,
      totalPieces: p.total_pieces,
      notes: p.notes,
      createdAt: p.created_at,
      updatedAt: p.updated_at,
      hits: results.map((h) => ({ player: h.player_name, connections: h.connection_count, createdAt: h.created_at, updatedAt: h.updated_at })),
    });
  }
  return { schema: 1, puzzles };
}

export async function deleteAllForUser(db: D1Database, userId: string): Promise<void> {
  await db.batch([
    db.prepare(`DELETE FROM ${H} WHERE puzzle_id IN (SELECT id FROM ${P} WHERE user_id = ?)`).bind(userId),
    db.prepare(`DELETE FROM ${P} WHERE user_id = ?`).bind(userId),
  ]);
}
