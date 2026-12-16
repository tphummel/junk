// All SQL for party-post (ADR 0007). Host functions take the owner's user id and put it in every statement;
// guest functions take an event id the caller got from a valid invitation token. Nothing else touches the tables.

export interface EventRow {
  id: string;
  user_id: string;
  title: string;
  starts_local: string;
  ends_local: string | null;
  tz: string;
  place: string;
  description: string;
  host_message: string;
  rsvp_deadline: string | null;
  max_party: number;
  token: string;
  closed: number;
  extra_opens: number;
  created_at: number;
  updated_at: number;
}

export interface GuestRow {
  id: string;
  event_id: string;
  name: string;
  response: "yes" | "no" | "maybe";
  party_size: number;
  secret_hash: string;
  created_at: number;
  updated_at: number;
}

export interface CommentRow {
  id: string;
  event_id: string;
  guest_id: string;
  guest_name: string;
  body: string;
  created_at: number;
}

export interface OpenStats {
  total: number;
  unique: number;
  lastAt: number | null;
}

/** The editable fields of a party. */
export interface EventFields {
  title: string;
  starts_local: string;
  ends_local: string | null;
  tz: string;
  place: string;
  description: string;
  host_message: string;
  rsvp_deadline: string | null;
  max_party: number;
}

const T = "app_party_post_events";
const G = "app_party_post_guests";
const C = "app_party_post_comments";
const O = "app_party_post_opens";

const countOf = async (db: D1Database, sql: string, ...args: unknown[]) => Number((await db.prepare(sql).bind(...args).first<number>("n")) ?? 0);

// ---- host: parties ----

export const listEvents = async (db: D1Database, userId: string) =>
  (await db.prepare(`SELECT * FROM ${T} WHERE user_id = ? ORDER BY starts_local DESC, id`).bind(userId).all<EventRow>()).results;

export const countEvents = (db: D1Database, userId: string) => countOf(db, `SELECT COUNT(*) AS n FROM ${T} WHERE user_id = ?`, userId);

export const getEvent = (db: D1Database, userId: string, id: string) =>
  db.prepare(`SELECT * FROM ${T} WHERE user_id = ? AND id = ?`).bind(userId, id).first<EventRow>();

export async function createEvent(db: D1Database, userId: string, id: string, token: string, f: EventFields, now: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO ${T} (id, user_id, title, starts_local, ends_local, tz, place, description, host_message, rsvp_deadline, max_party, token, closed, extra_opens, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
    )
    .bind(id, userId, f.title, f.starts_local, f.ends_local, f.tz, f.place, f.description, f.host_message, f.rsvp_deadline, f.max_party, token, now, now)
    .run();
}

export async function updateEvent(db: D1Database, userId: string, id: string, f: EventFields, now: number): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE ${T} SET title = ?, starts_local = ?, ends_local = ?, tz = ?, place = ?, description = ?, host_message = ?, rsvp_deadline = ?, max_party = ?, updated_at = ?
       WHERE user_id = ? AND id = ?`,
    )
    .bind(f.title, f.starts_local, f.ends_local, f.tz, f.place, f.description, f.host_message, f.rsvp_deadline, f.max_party, now, userId, id)
    .run();
  return (r.meta.changes ?? 0) > 0;
}

export async function setToken(db: D1Database, userId: string, id: string, token: string, now: number): Promise<boolean> {
  const r = await db.prepare(`UPDATE ${T} SET token = ?, updated_at = ? WHERE user_id = ? AND id = ?`).bind(token, now, userId, id).run();
  return (r.meta.changes ?? 0) > 0;
}

export async function setClosed(db: D1Database, userId: string, id: string, closed: boolean, now: number): Promise<boolean> {
  const r = await db.prepare(`UPDATE ${T} SET closed = ?, updated_at = ? WHERE user_id = ? AND id = ?`).bind(closed ? 1 : 0, now, userId, id).run();
  return (r.meta.changes ?? 0) > 0;
}

/** Deletes one party and everything under it. False if it is not this user's. */
export async function deleteEvent(db: D1Database, userId: string, id: string): Promise<boolean> {
  if (!(await getEvent(db, userId, id))) return false;
  const mine = `(SELECT id FROM ${T} WHERE user_id = ? AND id = ?)`;
  await db.batch([
    db.prepare(`DELETE FROM ${C} WHERE event_id IN ${mine}`).bind(userId, id),
    db.prepare(`DELETE FROM ${G} WHERE event_id IN ${mine}`).bind(userId, id),
    db.prepare(`DELETE FROM ${O} WHERE event_id IN ${mine}`).bind(userId, id),
    db.prepare(`DELETE FROM ${T} WHERE user_id = ? AND id = ?`).bind(userId, id),
  ]);
  return true;
}

/** Deletes every party this user hosts (account deletion). */
export async function deleteAllForUser(db: D1Database, userId: string): Promise<void> {
  const mine = `(SELECT id FROM ${T} WHERE user_id = ?)`;
  await db.batch([
    db.prepare(`DELETE FROM ${C} WHERE event_id IN ${mine}`).bind(userId),
    db.prepare(`DELETE FROM ${G} WHERE event_id IN ${mine}`).bind(userId),
    db.prepare(`DELETE FROM ${O} WHERE event_id IN ${mine}`).bind(userId),
    db.prepare(`DELETE FROM ${T} WHERE user_id = ?`).bind(userId),
  ]);
}

// ---- host: moderation (the owner is part of every statement) ----

export async function removeGuest(db: D1Database, userId: string, eventId: string, guestId: string): Promise<boolean> {
  const mine = `(SELECT id FROM ${T} WHERE user_id = ? AND id = ?)`;
  const exists = await countOf(db, `SELECT COUNT(*) AS n FROM ${G} WHERE id = ? AND event_id IN ${mine}`, guestId, userId, eventId);
  if (!exists) return false;
  await db.batch([
    db.prepare(`DELETE FROM ${C} WHERE guest_id = ? AND event_id IN ${mine}`).bind(guestId, userId, eventId),
    db.prepare(`DELETE FROM ${G} WHERE id = ? AND event_id IN ${mine}`).bind(guestId, userId, eventId),
  ]);
  return true;
}

export async function removeComment(db: D1Database, userId: string, eventId: string, commentId: string): Promise<boolean> {
  const mine = `(SELECT id FROM ${T} WHERE user_id = ? AND id = ?)`;
  const r = await db.prepare(`DELETE FROM ${C} WHERE id = ? AND event_id IN ${mine}`).bind(commentId, userId, eventId).run();
  return (r.meta.changes ?? 0) > 0;
}

// ---- guests: everything is scoped by an event id taken from a valid token ----

export const eventByToken = (db: D1Database, token: string) => db.prepare(`SELECT * FROM ${T} WHERE token = ?`).bind(token).first<EventRow>();

export const listGuests = async (db: D1Database, eventId: string) =>
  (await db.prepare(`SELECT * FROM ${G} WHERE event_id = ? ORDER BY created_at, id`).bind(eventId).all<GuestRow>()).results;

export const countGuests = (db: D1Database, eventId: string) => countOf(db, `SELECT COUNT(*) AS n FROM ${G} WHERE event_id = ?`, eventId);

export const getGuest = (db: D1Database, eventId: string, guestId: string) =>
  db.prepare(`SELECT * FROM ${G} WHERE event_id = ? AND id = ?`).bind(eventId, guestId).first<GuestRow>();

export async function addGuest(
  db: D1Database,
  eventId: string,
  g: { id: string; name: string; response: string; partySize: number; secretHash: string },
  now: number,
): Promise<void> {
  await db
    .prepare(`INSERT INTO ${G} (id, event_id, name, response, party_size, secret_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(g.id, eventId, g.name, g.response, g.partySize, g.secretHash, now, now)
    .run();
}

/** Changes only this guest's reply; the comments they already posted keep their name in step. */
export async function updateGuest(
  db: D1Database,
  eventId: string,
  guestId: string,
  g: { name: string; response: string; partySize: number },
  now: number,
): Promise<void> {
  await db.batch([
    db.prepare(`UPDATE ${G} SET name = ?, response = ?, party_size = ?, updated_at = ? WHERE event_id = ? AND id = ?`).bind(g.name, g.response, g.partySize, now, eventId, guestId),
    db.prepare(`UPDATE ${C} SET guest_name = ? WHERE event_id = ? AND guest_id = ?`).bind(g.name, eventId, guestId),
  ]);
}

export const listComments = async (db: D1Database, eventId: string) =>
  (await db.prepare(`SELECT * FROM ${C} WHERE event_id = ? ORDER BY created_at, id`).bind(eventId).all<CommentRow>()).results;

export const countComments = (db: D1Database, eventId: string) => countOf(db, `SELECT COUNT(*) AS n FROM ${C} WHERE event_id = ?`, eventId);

export async function addComment(db: D1Database, eventId: string, c: { id: string; guestId: string; guestName: string; body: string }, now: number): Promise<void> {
  await db
    .prepare(`INSERT INTO ${C} (id, event_id, guest_id, guest_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(c.id, eventId, c.guestId, c.guestName, c.body, now)
    .run();
}

// ---- open counts ----

/** Counts one view. Past `cap` distinct viewers only the running total grows. */
export async function recordOpen(db: D1Database, eventId: string, viewerId: string, now: number, cap: number): Promise<void> {
  const r = await db.prepare(`UPDATE ${O} SET opens = opens + 1, last_at = ? WHERE event_id = ? AND viewer_id = ?`).bind(now, eventId, viewerId).run();
  if ((r.meta.changes ?? 0) > 0) return;
  if ((await countOf(db, `SELECT COUNT(*) AS n FROM ${O} WHERE event_id = ?`, eventId)) >= cap) {
    await db.prepare(`UPDATE ${T} SET extra_opens = extra_opens + 1 WHERE id = ?`).bind(eventId).run();
    return;
  }
  await db.prepare(`INSERT OR IGNORE INTO ${O} (event_id, viewer_id, first_at, last_at, opens) VALUES (?, ?, ?, ?, 1)`).bind(eventId, viewerId, now, now).run();
}

export async function openStats(db: D1Database, ev: Pick<EventRow, "id" | "extra_opens">): Promise<OpenStats> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS unique_viewers, COALESCE(SUM(opens), 0) AS total, MAX(last_at) AS last_at FROM ${O} WHERE event_id = ?`)
    .bind(ev.id)
    .first<{ unique_viewers: number; total: number; last_at: number | null }>();
  return { total: Number(row?.total ?? 0) + ev.extra_opens, unique: Number(row?.unique_viewers ?? 0), lastAt: row?.last_at ?? null };
}

// ---- export ----

/** Everything one host holds, with no tokens, secrets or viewer ids (ADR 0007 point 6). */
export async function exportForUser(db: D1Database, userId: string) {
  const events = await listEvents(db, userId);
  const parties = [];
  for (const ev of events) {
    const guests = await listGuests(db, ev.id);
    const comments = await listComments(db, ev.id);
    const opens = await openStats(db, ev);
    parties.push({
      id: ev.id,
      title: ev.title,
      startsLocal: ev.starts_local,
      endsLocal: ev.ends_local,
      timeZone: ev.tz,
      place: ev.place,
      description: ev.description,
      hostMessage: ev.host_message,
      rsvpDeadline: ev.rsvp_deadline,
      maxPartySize: ev.max_party,
      rsvpsClosed: ev.closed === 1,
      createdAt: ev.created_at,
      updatedAt: ev.updated_at,
      guests: guests.map((g) => ({ name: g.name, response: g.response, partySize: g.party_size, createdAt: g.created_at, updatedAt: g.updated_at })),
      comments: comments.map((c) => ({ guestName: c.guest_name, body: c.body, createdAt: c.created_at })),
      opens: { total: opens.total, uniqueViewers: opens.unique, lastAt: opens.lastAt },
    });
  }
  return { schema: 1, parties };
}
