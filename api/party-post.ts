// party-post: party invitations, Worker-rendered at /party-post/ (ADR 0006). Design: api/party-post/README.md.
//   Hosts (signed in; signed-out visitors are redirected to /account/login):
//     GET  /                    their parties            GET/POST /new           create
//     GET  /:id                 details, replies, link   GET/POST /:id/edit      change details
//     POST /:id/rotate|close|reopen|delete               POST /:id/guests/:gid/remove, /:id/comments/:cid/remove
//   Guests (no account; the unguessable link is the permission):
//     GET  /i/:token            invitation               POST /i/:token/rsvp     create or change their reply
//     POST /i/:token/comment    add a comment            GET  /i/:token/event.ics  calendar file
//
// Store: shared D1, tables app_party_post_* (migration 0002). Host statements carry the owner's user id; guest
//   statements carry the event id found from the token. A guest's edit secret lives in their cookie; only its hash is stored.
// Caps per user: 20 parties; per party: 200 replies, 500 comments of 500 characters, 2000 tracked viewers (then only a
//   running total). Past a cap the answer is 429.
// Export and delete (ADR 0007): a host's parties, replies, comments and open counts, with no link tokens, edit secrets or
//   viewer ids; delete removes all of the host's parties and everything under them.
import { Hono } from "hono";
import { h } from "./auth-lib/html.ts";
import { loadAuth, sameOriginWrites, schemaReady, type Ctx, type Env } from "./auth-lib/session.ts";
import { registerUserData } from "./auth-lib/user-data.ts";
import { loginPath, randomToken } from "./auth-lib/util.ts";
import * as db from "./party-post/db.ts";
import { buildIcs, icsFileName } from "./party-post/ics.ts";
import { EMPTY_FORM, eventForm, formValuesOf, guestPage, hostDetail, hostList, layout, messagePage, type FormValues } from "./party-post/pages.ts";
import { hashSecret, newId, newSecret, newToken, TOKEN_RE } from "./party-post/token.ts";

export const MAX_PARTIES = 20;
export const MAX_GUESTS = 200;
export const MAX_COMMENTS = 500;
export const MAX_VIEWERS = 2000;
const COOKIE_MAX_AGE = 365 * 24 * 60 * 60;
/** Link-preview fetchers and common scripted clients: a view by one of these is not an open. */
const PREVIEW_UA = /bot|crawl|spider|preview|facebookexternalhit|facebot|whatsapp|telegram|slack|discord|skype|embedly|pinterest|vkshare|quora|curl|wget|python-requests/i;

registerUserData({
  name: "party-post",
  export: (env, userId) => db.exportForUser(env.DB, userId),
  delete: (env, userId) => db.deleteAllForUser(env.DB, userId),
});

const app = new Hono<Env>();

app.use("*", sameOriginWrites);
app.use("*", schemaReady);
app.use("*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
  c.header("X-Robots-Tag", "noindex");
  c.header("Referrer-Policy", "same-origin");
});

app.onError((err, c) => {
  console.error("party-post error", err instanceof Error ? err.message : err);
  return c.html(layout({ title: "Error", body: messagePage("Something went wrong", "Try again in a moment.") }), 500);
});

type Status = 200 | 400 | 403 | 404 | 429;
type PageOpts = Parameters<typeof layout>[0];
const page = (c: Ctx, o: PageOpts, status: Status = 200) => c.html(layout(o), status);

const HOST_NOTICES: Record<string, string> = {
  created: "Party created. Copy the invitation link below and send it to your guests.",
  saved: "Details saved.",
  rotated: "New link made. The old link no longer works.",
  closed: "Replies are closed.",
  reopened: "Replies are open again.",
  removed: "Removed.",
  deleted: "Party deleted.",
};
const HOST_ERRORS: Record<string, string> = { confirm: "Tick the box to confirm deleting the party." };
const GUEST_NOTICES: Record<string, string> = { rsvp: "Your reply is saved.", comment: "Comment posted." };

const flashOf = (c: Ctx, notices: Record<string, string>, errors: Record<string, string> = {}) => ({
  notice: notices[c.req.query("n") ?? ""],
  error: errors[c.req.query("e") ?? ""],
});

// ---- input ----

function clean(v: unknown, max: number, multiline = false): string {
  if (typeof v !== "string") return "";
  const s = v.replace(/\r\n?/g, "\n").replace(multiline ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, "");
  return s.trim().slice(0, max);
}

async function formOf(c: Ctx): Promise<Record<string, string>> {
  const body = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(body)) if (typeof v === "string") out[k] = v;
  return out;
}

const validLocal = (s: string) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + ":00Z")) && new Date(s + ":00Z").toISOString().slice(0, 16) === s;
const validDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z")) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;

function validTz(tz: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]{0,59}$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Today's date, `YYYY-MM-DD`, where the party is. */
const todayIn = (tz: string, now: number) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

function parseEventForm(f: Record<string, string>): { fields: db.EventFields } | { error: string; values: FormValues } {
  const values: FormValues = {
    title: clean(f.title, 100),
    starts_date: clean(f.starts_date, 10),
    starts_time: clean(f.starts_time, 8).slice(0, 5),
    ends_date: clean(f.ends_date, 10),
    ends_time: clean(f.ends_time, 8).slice(0, 5),
    tz: clean(f.tz, 60),
    place: clean(f.place, 300),
    description: clean(f.description, 2000, true),
    host_message: clean(f.host_message, 300, true),
    rsvp_deadline: clean(f.rsvp_deadline, 10),
    max_party: clean(f.max_party, 3),
  };
  const fail = (error: string) => ({ error, values });
  const timeOk = (t: string) => /^\d{2}:\d{2}$/.test(t);
  if (!values.title) return fail("Give the party a title of 1 to 100 characters.");
  if (!values.starts_date) return fail("Choose the start date.");
  if (!validDay(values.starts_date)) return fail("The start date is not valid.");
  if (!values.starts_time) return fail("Choose the start time.");
  const starts = `${values.starts_date}T${values.starts_time}`;
  if (!timeOk(values.starts_time) || !validLocal(starts)) return fail("The start time is not valid.");
  let ends: string | null = null;
  if (values.ends_date && !values.ends_time) return fail("Add the end time, or clear the end date.");
  if (values.ends_time) {
    const endsDate = values.ends_date || values.starts_date;
    if (!validDay(endsDate)) return fail("The end date is not valid.");
    ends = `${endsDate}T${values.ends_time}`;
    if (!timeOk(values.ends_time) || !validLocal(ends)) return fail("The end time is not valid.");
    if (ends <= starts) return fail("The end must be after the start.");
  }
  if (!validTz(values.tz)) return fail("Use a time zone name such as America/Los_Angeles or UTC.");
  if (values.rsvp_deadline && !validDay(values.rsvp_deadline)) return fail("The reply-by date is not valid.");
  const max = Number(values.max_party);
  if (!/^\d{1,2}$/.test(values.max_party) || max < 1 || max > 20) return fail("Choose between 1 and 20 people per reply.");
  return {
    fields: {
      title: values.title,
      starts_local: starts,
      ends_local: ends,
      tz: values.tz,
      place: values.place,
      description: values.description,
      host_message: values.host_message,
      rsvp_deadline: values.rsvp_deadline || null,
      max_party: max,
    },
  };
}

function readCookie(c: Ctx, name: string): string | null {
  const header = c.req.header("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

function setCookie(c: Ctx, name: string, value: string) {
  const secure = new URL(c.req.url).protocol === "https:";
  c.header("Set-Cookie", `${name}=${value}; Path=/party-post/i; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}${secure ? "; Secure" : ""}`, { append: true });
}

// ---- hosts ----

const ID = ":id{[A-Za-z0-9_-]{12}}";

/** Everything outside /i/ is the host's: signed-out visitors go to the login page. */
app.use("*", async (c, next) => {
  if (/^\/party-post\/i\//.test(c.req.path)) return next();
  if (!(await loadAuth(c))) {
    // After signing in, come back to this page; a form post comes back to the list instead.
    const url = new URL(c.req.url);
    return c.redirect(loginPath(c.req.method === "GET" ? url.pathname + url.search : "/party-post/"), 303);
  }
  await next();
});

const hostName = (c: Ctx) => c.get("auth")!.user.username;
const hostId = (c: Ctx) => c.get("auth")!.user.id;
const notFoundHost = (c: Ctx) => page(c, { title: "Not found", host: hostName(c), body: messagePage("Not found", "That party does not exist, or it is not yours.") }, 404);
const origin = (c: Ctx) => new URL(c.req.url).origin;

app.get("/", async (c) => {
  const events = await db.listEvents(c.env.DB, hostId(c));
  return page(c, { title: "Your parties", host: hostName(c), body: hostList(events), flash: flashOf(c, HOST_NOTICES) });
});

async function formPage(c: Ctx, title: string, v: FormValues, action: string, submit: string, cancel: string, error?: string, status: Status = 200) {
  const isNew = action === "/party-post/new";
  return page(c, { title, host: hostName(c), body: h`<h1>${title}</h1>${eventForm(v, action, submit, cancel, isNew)}`, flash: { error } }, status);
}

app.get("/new", (c) => formPage(c, "New party", EMPTY_FORM, "/party-post/new", "Create party", "/party-post/"));

app.post("/new", async (c) => {
  const parsed = parseEventForm(await formOf(c));
  if ("error" in parsed) return formPage(c, "New party", parsed.values, "/party-post/new", "Create party", "/party-post/", parsed.error, 400);
  if ((await db.countEvents(c.env.DB, hostId(c))) >= MAX_PARTIES) {
    return page(c, { title: "Too many parties", host: hostName(c), body: messagePage("Too many parties", `You can have ${MAX_PARTIES} parties. Delete one to make room.`) }, 429);
  }
  const id = newId();
  await db.createEvent(c.env.DB, hostId(c), id, newToken(), parsed.fields, Date.now());
  return c.redirect(`/party-post/${id}?n=created`, 303);
});

app.get(`/${ID}`, async (c) => {
  const ev = await db.getEvent(c.env.DB, hostId(c), c.req.param("id")!);
  if (!ev) return notFoundHost(c);
  const [guests, comments, opens] = await Promise.all([db.listGuests(c.env.DB, ev.id), db.listComments(c.env.DB, ev.id), db.openStats(c.env.DB, ev)]);
  const link = `${origin(c)}/party-post/i/${ev.token}`;
  return page(c, { title: ev.title, host: hostName(c), body: hostDetail({ ev, link, guests, comments, opens }), flash: flashOf(c, HOST_NOTICES, HOST_ERRORS) });
});

app.get(`/${ID}/edit`, async (c) => {
  const ev = await db.getEvent(c.env.DB, hostId(c), c.req.param("id")!);
  if (!ev) return notFoundHost(c);
  return formPage(c, "Edit party", formValuesOf(ev), `/party-post/${ev.id}/edit`, "Save", `/party-post/${ev.id}`);
});

app.post(`/${ID}/edit`, async (c) => {
  const id = c.req.param("id")!;
  const ev = await db.getEvent(c.env.DB, hostId(c), id);
  if (!ev) return notFoundHost(c);
  const parsed = parseEventForm(await formOf(c));
  if ("error" in parsed) return formPage(c, "Edit party", parsed.values, `/party-post/${id}/edit`, "Save", `/party-post/${id}`, parsed.error, 400);
  await db.updateEvent(c.env.DB, hostId(c), id, parsed.fields, Date.now());
  return c.redirect(`/party-post/${id}?n=saved`, 303);
});

app.post(`/${ID}/rotate`, async (c) => {
  const id = c.req.param("id")!;
  if (!(await db.setToken(c.env.DB, hostId(c), id, newToken(), Date.now()))) return notFoundHost(c);
  return c.redirect(`/party-post/${id}?n=rotated`, 303);
});

for (const [action, closed, notice] of [["close", true, "closed"], ["reopen", false, "reopened"]] as const) {
  app.post(`/${ID}/${action}`, async (c) => {
    const id = c.req.param("id")!;
    if (!(await db.setClosed(c.env.DB, hostId(c), id, closed, Date.now()))) return notFoundHost(c);
    return c.redirect(`/party-post/${id}?n=${notice}`, 303);
  });
}

app.post(`/${ID}/delete`, async (c) => {
  const id = c.req.param("id")!;
  if (!(await db.getEvent(c.env.DB, hostId(c), id))) return notFoundHost(c);
  if ((await formOf(c)).confirm !== "yes") return c.redirect(`/party-post/${id}?e=confirm`, 303);
  await db.deleteEvent(c.env.DB, hostId(c), id);
  return c.redirect("/party-post/?n=deleted", 303);
});

app.post(`/${ID}/guests/:gid/remove`, async (c) => {
  const id = c.req.param("id")!;
  if (!(await db.removeGuest(c.env.DB, hostId(c), id, c.req.param("gid")!.slice(0, 40)))) return notFoundHost(c);
  return c.redirect(`/party-post/${id}?n=removed`, 303);
});

app.post(`/${ID}/comments/:cid/remove`, async (c) => {
  const id = c.req.param("id")!;
  if (!(await db.removeComment(c.env.DB, hostId(c), id, c.req.param("cid")!.slice(0, 40)))) return notFoundHost(c);
  return c.redirect(`/party-post/${id}?n=removed`, 303);
});

// ---- guests ----

const notFoundGuest = (c: Ctx) => page(c, { title: "Not found", body: messagePage("Invitation not found", "This link is not valid. Ask the host for the current link.") }, 404);

/** The party this link names, or null. Unknown, malformed and replaced links look the same. */
async function inviteOf(c: Ctx): Promise<db.EventRow | null> {
  const token = c.req.param("token") ?? "";
  return TOKEN_RE.test(token) ? db.eventByToken(c.env.DB, token) : null;
}

/** This browser's own reply, proved by the secret in its cookie. */
async function guestOf(c: Ctx, ev: db.EventRow): Promise<db.GuestRow | null> {
  const value = readCookie(c, `pp_g_${ev.id}`);
  if (!value) return null;
  const dot = value.indexOf(".");
  if (dot < 1) return null;
  const guest = await db.getGuest(c.env.DB, ev.id, value.slice(0, dot).slice(0, 40));
  return guest && guest.secret_hash === (await hashSecret(value.slice(dot + 1, dot + 80))) ? guest : null;
}

function shutReason(ev: db.EventRow, now: number): string | null {
  if (ev.closed) return "The host has closed replies.";
  if (ev.rsvp_deadline && todayIn(ev.tz, now) > ev.rsvp_deadline) return "The reply deadline has passed.";
  return null;
}

async function guestView(c: Ctx, ev: db.EventRow, token: string, extra: Partial<Parameters<typeof guestPage>[0]> = {}) {
  const [guests, comments, me] = await Promise.all([db.listGuests(c.env.DB, ev.id), db.listComments(c.env.DB, ev.id), guestOf(c, ev)]);
  return guestPage({ ev, token, guests, comments, me, shut: shutReason(ev, Date.now()), ...extra });
}

/** Counts a view, once per browser cookie. Not counted: the host, link-preview fetchers, HEAD, and the redirect after a post. */
async function countOpen(c: Ctx, ev: db.EventRow): Promise<void> {
  if (c.req.method !== "GET" || c.req.query("n") || PREVIEW_UA.test(c.req.header("user-agent") ?? "")) return;
  if ((await loadAuth(c))?.user.id === ev.user_id) return;
  const name = `pp_v_${ev.id}`;
  let viewer = readCookie(c, name);
  const known = viewer !== null && /^[A-Za-z0-9_-]{22}$/.test(viewer);
  if (!known) viewer = randomToken(16);
  await db.recordOpen(c.env.DB, ev.id, viewer!, Date.now(), MAX_VIEWERS);
  if (!known) setCookie(c, name, viewer!);
}

app.get("/i/:token", async (c) => {
  const ev = await inviteOf(c);
  if (!ev) return notFoundGuest(c);
  await countOpen(c, ev);
  return page(c, { title: ev.title, body: await guestView(c, ev, ev.token), flash: flashOf(c, GUEST_NOTICES) });
});

app.post("/i/:token/rsvp", async (c) => {
  const ev = await inviteOf(c);
  if (!ev) return notFoundGuest(c);
  const f = await formOf(c);
  const now = Date.now();
  const render = async (error: string, status: Status) =>
    page(c, { title: ev.title, body: await guestView(c, ev, ev.token, { draft: { name: clean(f.name, 60), response: f.response ?? "yes", size: clean(f.size, 3) } }), flash: { error } }, status);
  if (shutReason(ev, now)) return render("Replies are closed, so your reply was not saved.", 403);
  const name = clean(f.name, 60);
  const response = f.response;
  if (!name) return render("Enter your name.", 400);
  if (response !== "yes" && response !== "maybe" && response !== "no") return render("Choose going, maybe or can't go.", 400);
  const size = response === "no" ? 0 : Number(clean(f.size, 3));
  if (response !== "no" && (!Number.isInteger(size) || size < 1 || size > ev.max_party)) return render(`Choose between 1 and ${ev.max_party} people.`, 400);
  const me = await guestOf(c, ev);
  if (me) {
    await db.updateGuest(c.env.DB, ev.id, me.id, { name, response, partySize: size }, now);
  } else {
    if ((await db.countGuests(c.env.DB, ev.id)) >= MAX_GUESTS) return render("This party has reached its limit of replies.", 429);
    const id = newId();
    const secret = newSecret();
    await db.addGuest(c.env.DB, ev.id, { id, name, response, partySize: size, secretHash: await hashSecret(secret) }, now);
    setCookie(c, `pp_g_${ev.id}`, `${id}.${secret}`);
  }
  return c.redirect(`/party-post/i/${ev.token}?n=rsvp`, 303);
});

app.post("/i/:token/comment", async (c) => {
  const ev = await inviteOf(c);
  if (!ev) return notFoundGuest(c);
  const f = await formOf(c);
  const body = clean(f.body, 500, true);
  const render = async (error: string, status: Status) =>
    page(c, { title: ev.title, body: await guestView(c, ev, ev.token, { draft: { name: "", response: "yes", size: "1", comment: body } }), flash: { error } }, status);
  if (shutReason(ev, Date.now())) return render("Replies are closed, so your comment was not posted.", 403);
  const me = await guestOf(c, ev);
  if (!me) return render("Reply to the invitation first, then add a comment.", 403);
  if (!body) return render("Write a comment of 1 to 500 characters.", 400);
  if ((await db.countComments(c.env.DB, ev.id)) >= MAX_COMMENTS) return render("This party has reached its limit of comments.", 429);
  await db.addComment(c.env.DB, ev.id, { id: newId(), guestId: me.id, guestName: me.name, body }, Date.now());
  return c.redirect(`/party-post/i/${ev.token}?n=comment`, 303);
});

app.get("/i/:token/event.ics", async (c) => {
  const ev = await inviteOf(c);
  if (!ev) return notFoundGuest(c);
  const ics = buildIcs({ id: ev.id, title: ev.title, startsLocal: ev.starts_local, endsLocal: ev.ends_local, tz: ev.tz, place: ev.place, description: ev.description });
  return new Response(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${icsFileName(ev.title)}"`,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      "Referrer-Policy": "same-origin",
    },
  });
});

app.notFound((c) => {
  const signedIn = c.get("auth");
  return c.html(layout({ title: "Not found", host: signedIn?.user.username, body: messagePage("Not found", "There is nothing at this address.") }), 404);
});

export default app;
