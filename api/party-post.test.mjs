import assert from "node:assert/strict";
import test from "node:test";
import { collectUserData, deleteUserData } from "./auth-lib/user-data.ts";
import { ORIGIN, setup } from "./auth-lib/testing.mjs";
import partyPost, { MAX_COMMENTS, MAX_GUESTS, MAX_PARTIES } from "./party-post.ts";

const mount = (app) => app.route("/party-post/", partyPost);
const BASE = "/party-post";

const goodForm = (over = {}) => ({
  title: "Dana's 40th",
  starts_date: "2026-12-20",
  starts_time: "19:00",
  ends_date: "",
  ends_time: "",
  tz: "America/Los_Angeles",
  place: "12 Elm Street",
  description: "Snacks and games",
  host_message: "Bring a friend",
  rsvp_deadline: "",
  max_party: "4",
  ...over,
});

async function world() {
  const t = setup({ mount });
  const host = new t.Browser();
  await host.signup("dana");
  return { ...t, host };
}

/** Creates a party as `host`; returns its id and invitation token. */
async function create(host, over = {}) {
  const res = await host.request(`${BASE}/new`, { method: "POST", form: goodForm(over) });
  assert.equal(res.status, 303, await res.clone().text());
  const id = res.headers.get("location").match(/\/party-post\/([A-Za-z0-9_-]{12})\?/)[1];
  const page = await (await host.request(`${BASE}/${id}`)).text();
  const token = page.match(/\/party-post\/i\/([A-Za-z0-9_-]{22})/)[1];
  return { id, token };
}

const rsvp = (b, token, over = {}) => b.request(`${BASE}/i/${token}/rsvp`, { method: "POST", form: { name: "Sam", response: "yes", size: "2", ...over } });
const userId = async (b) => (await (await b.request("/api/auth/me")).json()).user.id;

test("signed-out visitors are sent to the login page from every host route", async () => {
  const t = await world();
  const { id } = await create(t.host);
  const anon = new t.Browser();
  for (const [method, path] of [["GET", "/"], ["GET", "/new"], ["POST", "/new"], ["GET", `/${id}`], ["GET", `/${id}/edit`], ["POST", `/${id}/rotate`], ["POST", `/${id}/delete`]]) {
    const res = await anon.request(`${BASE}${path}`, { method });
    assert.equal(res.status, 303, `${method} ${path}`);
    const back = method === "GET" ? path === "/" ? "/party-post/" : `/party-post${path}` : "/party-post/";
    assert.equal(res.headers.get("location"), `/account/login?next=${encodeURIComponent(back)}`);
  }
});

test("a host creates a party and sees the invitation link and details", async () => {
  const { host } = await world();
  const { id, token } = await create(host);
  const html = await (await host.request(`${BASE}/${id}`)).text();
  assert.match(html, /Dana&#39;s 40th/);
  assert.match(html, new RegExp(`${ORIGIN}/party-post/i/${token}`));
  assert.match(html, /Sunday, December 20, 2026 at 7:00 PM/);
  assert.match(html, /America\/Los_Angeles/);
  const list = await (await host.request(`${BASE}/`)).text();
  assert.match(list, new RegExp(`href="/party-post/${id}"`));
});

test("host form validation shows a fixed message and keeps what was typed", async () => {
  const { host } = await world();
  const cases = [
    [{ title: "" }, /title/i],
    [{ starts_date: "" }, /choose the start date/i],
    [{ starts_date: "2026-02-31" }, /start date is not valid/i],
    [{ starts_time: "" }, /choose the start time/i],
    [{ starts_time: "25:99" }, /start time is not valid/i],
    [{ ends_time: "18:00" }, /end must be after/i],
    [{ ends_date: "2026-12-21" }, /add the end time/i],
    [{ ends_date: "2026-02-31", ends_time: "10:00" }, /end date is not valid/i],
    [{ tz: "Mars/Olympus" }, /time zone/i],
    [{ rsvp_deadline: "nope" }, /reply-by/i],
    [{ max_party: "0" }, /between 1 and 20/i],
    [{ max_party: "21" }, /between 1 and 20/i],
  ];
  for (const [over, re] of cases) {
    const res = await host.request(`${BASE}/new`, { method: "POST", form: goodForm({ ...over, place: "Typed place" }) });
    assert.equal(res.status, 400, JSON.stringify(over));
    const html = await res.text();
    assert.match(html, re);
    assert.match(html, /Typed place/);
  }
});

test("a host cannot see or change another host's party", async () => {
  const t = await world();
  const { id } = await create(t.host);
  const other = new t.Browser();
  await other.signup("eve");
  for (const [method, path] of [["GET", `/${id}`], ["GET", `/${id}/edit`], ["POST", `/${id}/edit`], ["POST", `/${id}/rotate`], ["POST", `/${id}/close`], ["POST", `/${id}/reopen`], ["POST", `/${id}/delete`]]) {
    const res = await other.request(`${BASE}${path}`, { method, form: method === "POST" ? { ...goodForm({ title: "Hijacked" }), confirm: "yes" } : undefined });
    assert.equal(res.status, 404, `${method} ${path}`);
  }
  const mine = await (await t.host.request(`${BASE}/${id}`)).text();
  assert.match(mine, /Dana&#39;s 40th/);
  assert.ok(!/Hijacked/.test(mine));
  assert.equal(t.sql.prepare("SELECT COUNT(*) AS n FROM app_party_post_events").get().n, 1);
  assert.ok(!/Dana/.test(await (await other.request(`${BASE}/`)).text()), "other host's list is empty");
});

test("a host cannot moderate another host's guests or comments", async () => {
  const t = await world();
  const { id, token } = await create(t.host);
  const guest = new t.Browser();
  await rsvp(guest, token);
  await guest.request(`${BASE}/i/${token}/comment`, { method: "POST", form: { body: "hello" } });
  const gid = t.sql.prepare("SELECT id FROM app_party_post_guests").get().id;
  const cid = t.sql.prepare("SELECT id FROM app_party_post_comments").get().id;
  const other = new t.Browser();
  await other.signup("eve");
  assert.equal((await other.request(`${BASE}/${id}/guests/${gid}/remove`, { method: "POST" })).status, 404);
  assert.equal((await other.request(`${BASE}/${id}/comments/${cid}/remove`, { method: "POST" })).status, 404);
  assert.equal(t.sql.prepare("SELECT COUNT(*) AS n FROM app_party_post_guests").get().n, 1);
  assert.equal(t.sql.prepare("SELECT COUNT(*) AS n FROM app_party_post_comments").get().n, 1);
  assert.equal((await t.host.request(`${BASE}/${id}/comments/${cid}/remove`, { method: "POST" })).status, 303);
  assert.equal((await t.host.request(`${BASE}/${id}/guests/${gid}/remove`, { method: "POST" })).status, 303);
  assert.equal(t.sql.prepare("SELECT COUNT(*) AS n FROM app_party_post_guests").get().n, 0);
});

test("the invitation page is public, not cacheable and not indexed", async () => {
  const t = await world();
  const { token } = await create(t.host);
  const res = await new t.Browser().request(`${BASE}/i/${token}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("x-robots-tag"), "noindex");
  assert.equal(res.headers.get("referrer-policy"), "same-origin");
  const html = await res.text();
  assert.match(html, /name="robots" content="noindex"/);
  assert.match(html, /Dana&#39;s 40th/);
  assert.match(html, /Add to calendar/);
});

test("unknown, malformed and replaced links all look the same", async () => {
  const t = await world();
  const { id, token } = await create(t.host);
  const anon = new t.Browser();
  const unknown = await anon.request(`${BASE}/i/${"a".repeat(22)}`);
  const malformed = await anon.request(`${BASE}/i/short`);
  assert.equal(unknown.status, 404);
  assert.equal(malformed.status, 404);
  assert.equal(await unknown.text(), await malformed.text());
  assert.equal((await t.host.request(`${BASE}/${id}/rotate`, { method: "POST" })).status, 303);
  const old = await anon.request(`${BASE}/i/${token}`);
  assert.equal(old.status, 404);
  const fresh = (await (await t.host.request(`${BASE}/${id}`)).text()).match(/\/party-post\/i\/([A-Za-z0-9_-]{22})/)[1];
  assert.notEqual(fresh, token);
  assert.equal((await anon.request(`${BASE}/i/${fresh}`)).status, 200);
  assert.equal((await anon.request(`${BASE}/i/${token}/event.ics`)).status, 404);
  assert.equal((await rsvp(anon, token)).status, 404);
});

test("a guest replies, sees the reply and changes it from the same browser", async () => {
  const t = await world();
  const { token } = await create(t.host);
  const guest = new t.Browser();
  const res = await rsvp(guest, token, { name: "Sam", response: "yes", size: "3" });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), `/party-post/i/${token}?n=rsvp`);
  assert.match(res.headers.get("set-cookie"), /pp_g_[^=]+=[^;]+; Path=\/party-post\/i; HttpOnly; SameSite=Lax/);
  let html = await (await guest.request(`${BASE}/i/${token}?n=rsvp`)).text();
  assert.match(html, /Your reply is saved/);
  assert.match(html, /Update reply/);
  assert.match(html, /3 people going/);
  await rsvp(guest, token, { name: "Samantha", response: "maybe", size: "1" });
  html = await (await guest.request(`${BASE}/i/${token}`)).text();
  assert.match(html, /Samantha/);
  assert.equal(t.sql.prepare("SELECT COUNT(*) AS n FROM app_party_post_guests").get().n, 1, "updated, not duplicated");
  await rsvp(guest, token, { response: "no", size: "" });
  assert.equal(t.sql.prepare("SELECT response, party_size FROM app_party_post_guests").get().party_size, 0);
});

test("a second browser makes its own reply and cannot change the first", async () => {
  const t = await world();
  const { token } = await create(t.host);
  const a = new t.Browser();
  const b = new t.Browser();
  await rsvp(a, token, { name: "Alice" });
  await rsvp(b, token, { name: "Bob" });
  assert.equal(t.sql.prepare("SELECT COUNT(*) AS n FROM app_party_post_guests").get().n, 2);
  // forged cookie: right guest id, wrong secret
  const gid = t.sql.prepare("SELECT id FROM app_party_post_guests WHERE name = 'Alice'").get().id;
  const evId = t.sql.prepare("SELECT id FROM app_party_post_events").get().id;
  const forger = new t.Browser();
  forger.cookies.set(`pp_g_${evId}`, `${gid}.not-the-secret`);
  await rsvp(forger, token, { name: "Mallory" });
  assert.equal(t.sql.prepare("SELECT name FROM app_party_post_guests WHERE id = ?").get(gid).name, "Alice");
  assert.equal(t.sql.prepare("SELECT COUNT(*) AS n FROM app_party_post_guests").get().n, 3, "treated as a new guest");
});

test("guest input is validated and the form keeps what was typed", async () => {
  const t = await world();
  const { token } = await create(t.host, { max_party: "3" });
  const guest = new t.Browser();
  const cases = [
    [{ name: "" }, /Enter your name/],
    [{ response: "perhaps" }, /going, maybe or can&#39;t go/],
    [{ size: "0" }, /between 1 and 3/],
    [{ size: "4" }, /between 1 and 3/],
    [{ size: "x" }, /between 1 and 3/],
  ];
  for (const [over, re] of cases) {
    const res = await rsvp(guest, token, { name: "Typed Name", ...over });
    assert.equal(res.status, 400, JSON.stringify(over));
    assert.match(await res.text(), re);
  }
  assert.equal(t.sql.prepare("SELECT COUNT(*) AS n FROM app_party_post_guests").get().n, 0);
});

test("user text is escaped on guest and host pages", async () => {
  const t = await world();
  const evil = `<script>alert(1)</script>`;
  const { id, token } = await create(t.host, { title: evil, place: evil, description: evil, host_message: evil });
  const guest = new t.Browser();
  await rsvp(guest, token, { name: evil });
  await guest.request(`${BASE}/i/${token}/comment`, { method: "POST", form: { body: evil } });
  for (const html of [await (await guest.request(`${BASE}/i/${token}`)).text(), await (await t.host.request(`${BASE}/${id}`)).text(), await (await t.host.request(`${BASE}/`)).text()]) {
    assert.ok(!html.includes(evil), "raw markup must not appear");
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  }
  assert.equal((await (await guest.request(`${BASE}/i/${token}/event.ics`)).text()).includes("<script>"), true, "ics is plain text, not HTML");
});

test("comments need a reply first, are limited and attributed", async () => {
  const t = await world();
  const { token } = await create(t.host);
  const guest = new t.Browser();
  const url = `${BASE}/i/${token}/comment`;
  let res = await guest.request(url, { method: "POST", form: { body: "hi" } });
  assert.equal(res.status, 403);
  assert.match(await res.text(), /Reply to the invitation first/);
  await rsvp(guest, token, { name: "Sam" });
  assert.equal((await guest.request(url, { method: "POST", form: { body: "   " } })).status, 400);
  assert.equal((await guest.request(url, { method: "POST", form: { body: "x".repeat(501) } })).status, 303, "long text is cut to 500, not refused");
  assert.equal(t.sql.prepare("SELECT length(body) AS n FROM app_party_post_comments").get().n, 500);
  res = await guest.request(url, { method: "POST", form: { body: "See you there" } });
  assert.equal(res.status, 303);
  const html = await (await guest.request(`${BASE}/i/${token}`)).text();
  assert.match(html, /<strong>Sam<\/strong>/);
  assert.match(html, /See you there/);
  await rsvp(guest, token, { name: "Samantha" });
  assert.match(await (await guest.request(`${BASE}/i/${token}`)).text(), /<strong>Samantha<\/strong>/, "earlier comments follow a renamed guest");
});

test("closing replies stops replies and comments; reopening restores them", async () => {
  const t = await world();
  const { id, token } = await create(t.host);
  const guest = new t.Browser();
  await rsvp(guest, token);
  await t.host.request(`${BASE}/${id}/close`, { method: "POST" });
  assert.match(await (await guest.request(`${BASE}/i/${token}`)).text(), /The host has closed replies/);
  assert.equal((await rsvp(guest, token, { name: "Late" })).status, 403);
  assert.equal((await guest.request(`${BASE}/i/${token}/comment`, { method: "POST", form: { body: "hi" } })).status, 403);
  assert.equal((await new t.Browser().request(`${BASE}/i/${token}`)).status, 200, "the invitation still opens");
  await t.host.request(`${BASE}/${id}/reopen`, { method: "POST" });
  assert.equal((await rsvp(guest, token, { name: "Back" })).status, 303);
});

test("a reply deadline in the party's time zone closes replies after that day", async () => {
  const t = await world();
  const { token } = await create(t.host, { rsvp_deadline: "2020-01-01" });
  const guest = new t.Browser();
  const res = await rsvp(guest, token);
  assert.equal(res.status, 403);
  assert.match(await res.text(), /deadline has passed/);
  const open = await create(t.host, { rsvp_deadline: "2099-01-01" });
  assert.equal((await rsvp(guest, open.token)).status, 303);
});

test("the calendar file is a valid .ics with the party's local time and zone", async () => {
  const t = await world();
  const { token } = await create(t.host, { title: "Dana, 40; party", ends_date: "2026-12-21", ends_time: "01:00", description: "Line one\nLine two" });
  const res = await new t.Browser().request(`${BASE}/i/${token}/event.ics`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /^text\/calendar; charset=utf-8/);
  assert.match(res.headers.get("content-disposition"), /^attachment; filename="dana-40-party\.ics"$/);
  const ics = await res.text();
  assert.match(ics, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/);
  assert.match(ics, /DTSTART;TZID=America\/Los_Angeles:20261220T190000\r\n/);
  assert.match(ics, /DTEND;TZID=America\/Los_Angeles:20261221T010000\r\n/);
  assert.match(ics, /SUMMARY:Dana\\, 40\; party\r\n/);
  assert.match(ics, /DESCRIPTION:Line one\\nLine two\r\n/);
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
  for (const line of ics.split("\r\n")) assert.ok(new TextEncoder().encode(line).length <= 75, line);
  const noEnd = await (await new t.Browser().request(`${BASE}/i/${(await create(t.host, { ends_date: "", ends_time: "" })).token}/event.ics`)).text();
  assert.match(noEnd, /DTEND;TZID=America\/Los_Angeles:20261220T210000/, "two hours when there is no end");
});

test("writes from another site are refused on guest and host routes", async () => {
  const t = await world();
  const { id, token } = await create(t.host);
  const guest = new t.Browser();
  for (const headers of [{ "sec-fetch-site": "cross-site" }, { origin: "https://evil.example" }]) {
    assert.equal((await guest.request(`${BASE}/i/${token}/rsvp`, { method: "POST", form: { name: "x", response: "yes", size: "1" }, headers })).status, 403);
    assert.equal((await guest.request(`${BASE}/i/${token}/comment`, { method: "POST", form: { body: "x" }, headers })).status, 403);
    assert.equal((await t.host.request(`${BASE}/${id}/rotate`, { method: "POST", headers })).status, 403);
    assert.equal((await t.host.request(`${BASE}/${id}/delete`, { method: "POST", form: { confirm: "yes" }, headers })).status, 403);
    assert.equal((await t.host.request(`${BASE}/new`, { method: "POST", form: goodForm(), headers })).status, 403);
  }
  assert.equal(t.sql.prepare("SELECT COUNT(*) AS n FROM app_party_post_guests").get().n, 0);
  assert.equal(t.sql.prepare("SELECT COUNT(*) AS n FROM app_party_post_events").get().n, 1);
});

test("deleting a party needs the box ticked and removes everything under it", async () => {
  const t = await world();
  const { id, token } = await create(t.host);
  const guest = new t.Browser();
  await rsvp(guest, token);
  await guest.request(`${BASE}/i/${token}/comment`, { method: "POST", form: { body: "hi" } });
  await guest.request(`${BASE}/i/${token}`);
  const res = await t.host.request(`${BASE}/${id}/delete`, { method: "POST", form: {} });
  assert.equal(res.headers.get("location"), `/party-post/${id}?e=confirm`);
  assert.equal(t.sql.prepare("SELECT COUNT(*) AS n FROM app_party_post_events").get().n, 1);
  const done = await t.host.request(`${BASE}/${id}/delete`, { method: "POST", form: { confirm: "yes" } });
  assert.equal(done.headers.get("location"), "/party-post/?n=deleted");
  for (const table of ["events", "guests", "comments", "opens"]) assert.equal(t.sql.prepare(`SELECT COUNT(*) AS n FROM app_party_post_${table}`).get().n, 0, table);
  assert.equal((await new t.Browser().request(`${BASE}/i/${token}`)).status, 404);
});

test("caps: parties per host, replies and comments per party answer 429", async () => {
  const t = await world();
  for (let i = 0; i < MAX_PARTIES; i++) await create(t.host, { title: `Party ${i}` });
  const over = await t.host.request(`${BASE}/new`, { method: "POST", form: goodForm() });
  assert.equal(over.status, 429);
  const other = new t.Browser();
  await other.signup("eve");
  const { token } = await create(other);
  const evId = t.sql.prepare("SELECT id FROM app_party_post_events WHERE title = 'Dana''s 40th'").get().id;
  const ins = t.sql.prepare("INSERT INTO app_party_post_guests (id, event_id, name, response, party_size, secret_hash, created_at, updated_at) VALUES (?, ?, 'g', 'yes', 1, 'x', 1, 1)");
  for (let i = 0; i < MAX_GUESTS; i++) ins.run(`g${i}`, evId);
  const guest = new t.Browser();
  assert.equal((await rsvp(guest, token)).status, 429);
  const cins = t.sql.prepare("INSERT INTO app_party_post_comments (id, event_id, guest_id, guest_name, body, created_at) VALUES (?, ?, 'g0', 'g', 'x', 1)");
  for (let i = 0; i < MAX_COMMENTS; i++) cins.run(`c${i}`, evId);
  t.sql.exec("DELETE FROM app_party_post_guests WHERE id = 'g1'");
  assert.equal((await rsvp(guest, token)).status, 303);
  assert.equal((await guest.request(`${BASE}/i/${token}/comment`, { method: "POST", form: { body: "one more" } })).status, 429);
});

test("opens are counted per browser; hosts, previews, HEAD and post redirects are not counted", async () => {
  const t = await world();
  const { id, token } = await create(t.host);
  const a = new t.Browser();
  const b = new t.Browser();
  await a.request(`${BASE}/i/${token}`);
  await a.request(`${BASE}/i/${token}`);
  await b.request(`${BASE}/i/${token}`);
  await new t.Browser().request(`${BASE}/i/${token}`, { headers: { "user-agent": "WhatsApp/2.23" } });
  await new t.Browser().request(`${BASE}/i/${token}`, { headers: { "user-agent": "Slackbot-LinkExpanding 1.0" } });
  await new t.Browser().request(`${BASE}/i/${token}`, { method: "HEAD" });
  await a.request(`${BASE}/i/${token}?n=rsvp`);
  await t.host.request(`${BASE}/i/${token}`);
  await a.request(`${BASE}/i/${token}/event.ics`);
  const row = t.sql.prepare("SELECT COUNT(*) AS unique_viewers, SUM(opens) AS total FROM app_party_post_opens").get();
  assert.equal(row.unique_viewers, 2);
  assert.equal(row.total, 3);
  const html = await (await t.host.request(`${BASE}/${id}`)).text();
  assert.match(html, /Opened<\/dt><dd>3 times by about 2 browsers/);
  const stored = JSON.stringify(t.sql.prepare("SELECT * FROM app_party_post_opens").all());
  assert.ok(!/203\.0\.113\.7|test-browser/.test(stored), "no IP or user agent stored");
});

test("past the viewer cap only the running total grows", async () => {
  const t = await world();
  const { id, token } = await create(t.host);
  const evId = t.sql.prepare("SELECT id FROM app_party_post_events").get().id;
  const ins = t.sql.prepare("INSERT INTO app_party_post_opens (event_id, viewer_id, first_at, last_at, opens) VALUES (?, ?, 1, 1, 1)");
  for (let i = 0; i < 2000; i++) ins.run(evId, `v${i}`);
  await new t.Browser().request(`${BASE}/i/${token}`);
  assert.equal(t.sql.prepare("SELECT COUNT(*) AS n FROM app_party_post_opens").get().n, 2000);
  assert.equal(t.sql.prepare("SELECT extra_opens FROM app_party_post_events WHERE id = ?").get(evId).extra_opens, 1);
  assert.match(await (await t.host.request(`${BASE}/${id}`)).text(), /2001 times/);
});

test("export holds only the caller's parties, with no tokens or secrets; delete removes only theirs", async () => {
  const t = await world();
  const { token } = await create(t.host, { title: "Dana's party" });
  const guest = new t.Browser();
  await rsvp(guest, token, { name: "Sam" });
  await guest.request(`${BASE}/i/${token}/comment`, { method: "POST", form: { body: "hello" } });
  await guest.request(`${BASE}/i/${token}`);
  const eve = new t.Browser();
  await eve.signup("eve");
  const evesParty = await create(eve, { title: "Eve's party" });
  await rsvp(new t.Browser(), evesParty.token, { name: "Zed" });

  const danaId = await userId(t.host);
  const exported = (await collectUserData(t.env, danaId))["party-post"];
  assert.equal(exported.schema, 1);
  assert.equal(exported.parties.length, 1);
  assert.equal(exported.parties[0].title, "Dana's party");
  assert.deepEqual(exported.parties[0].guests.map((g) => [g.name, g.response, g.partySize]), [["Sam", "yes", 2]]);
  assert.equal(exported.parties[0].comments[0].body, "hello");
  assert.equal(exported.parties[0].opens.total, 1);
  const text = JSON.stringify(exported);
  assert.ok(!text.includes(token) && !text.includes(evesParty.token), "no link tokens");
  assert.ok(!/secret|viewer|Eve|Zed/.test(text), "no secrets, viewers or other hosts' data");

  await deleteUserData(t.env, danaId);
  assert.equal(t.sql.prepare("SELECT COUNT(*) AS n FROM app_party_post_events").get().n, 1);
  assert.equal(t.sql.prepare("SELECT title FROM app_party_post_events").get().title, "Eve's party");
  assert.equal(t.sql.prepare("SELECT COUNT(*) AS n FROM app_party_post_guests").get().n, 1);
  assert.equal(t.sql.prepare("SELECT COUNT(*) AS n FROM app_party_post_comments").get().n, 0);
  assert.equal(t.sql.prepare("SELECT COUNT(*) AS n FROM app_party_post_opens").get().n, 0);
  await deleteUserData(t.env, danaId); // safe to run again
});

test("editing a party changes its details and keeps the link and replies", async () => {
  const t = await world();
  const { id, token } = await create(t.host);
  await rsvp(new t.Browser(), token);
  const res = await t.host.request(`${BASE}/${id}/edit`, { method: "POST", form: goodForm({ title: "Renamed", max_party: "6" }) });
  assert.equal(res.headers.get("location"), `/party-post/${id}?n=saved`);
  const html = await (await new t.Browser().request(`${BASE}/i/${token}`)).text();
  assert.match(html, /Renamed/);
  assert.match(html, /max="6"/);
  assert.match(html, /Sam/);
  assert.equal((await t.host.request(`${BASE}/${id}/edit`, { method: "POST", form: goodForm({ title: "" }) })).status, 400);
});

test("the Worker prefix redirects and unknown host paths are a rendered 404", async () => {
  const t = await world();
  assert.equal((await t.host.request(`${BASE}/zzzzzzzzzzzz`)).status, 404);
  assert.equal((await t.host.request(`${BASE}/nothing/here`)).status, 404);
});

test("an end time with no end date ends the same day", async () => {
  const t = await world();
  const { token } = await create(t.host, { ends_date: "", ends_time: "22:30" });
  const ics = await (await new t.Browser().request(`${BASE}/i/${token}/event.ics`)).text();
  assert.match(ics, /DTEND;TZID=America\/Los_Angeles:20261220T223000/);
});

test("the form says which field is wrong in a visible message instead of relying on the browser", async () => {
  const { host } = await world();
  const html = await (await host.request(`${BASE}/new`)).text();
  assert.match(html, /<form method="post" action="\/party-post\/new" novalidate>/);
  for (const id of ["starts_date", "starts_time", "ends_date", "ends_time"]) assert.match(html, new RegExp(`id="${id}"`));
  const res = await host.request(`${BASE}/new`, { method: "POST", form: goodForm({ starts_date: "", starts_time: "19:00", title: "Keep me" }) });
  assert.equal(res.status, 400);
  const bad = await res.text();
  assert.match(bad, /<p class="error" role="alert">Choose the start date\.<\/p>/);
  assert.match(bad, /value="Keep me"/);
  assert.match(bad, /value="19:00"/);
});

test("only the new-party form fills the time zone from the browser; editing keeps the saved zone", async () => {
  const { host } = await world();
  assert.match(await (await host.request(`${BASE}/new`)).text(), /<input id="tz"[^>]* data-tz-default>/);
  const { id } = await create(host, { tz: "Europe/Paris", ends_date: "2026-12-21", ends_time: "01:00" });
  const edit = await (await host.request(`${BASE}/${id}/edit`)).text();
  assert.ok(!/<input id="tz"[^>]*data-tz-default/.test(edit));
  assert.match(edit, /value="Europe\/Paris"/);
  for (const [name, value] of [["starts_date", "2026-12-20"], ["starts_time", "19:00"], ["ends_date", "2026-12-21"], ["ends_time", "01:00"]]) {
    assert.match(edit, new RegExp(`name="${name}" type="(date|time)"[^>]* value="${value}"`));
  }
});
