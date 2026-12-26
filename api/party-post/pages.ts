// Page templates for party-post (ADR 0006, 0003, 0004). Every interpolation is escaped by `h` unless it is
// already the result of `h` or wrapped in raw(); there is exactly one raw() use, the pre-built layout pieces.
import { esc, h, raw } from "../auth-lib/html.ts";
import { googleCalendarUrl } from "./ics.ts";
import type { CommentRow, EventRow, GuestRow, OpenStats } from "./db.ts";

export type Html = ReturnType<typeof h>;

export const VERSION = "2026-12-16T22:00:00Z";

const CSS = `
html { touch-action: manipulation; }
:root {
  color-scheme: light dark;
  /* golden-angle seed: #2DD2D0 cw */
  /* >= 4.5:1 on #FFFFFF (light) and #111111 (dark) */
  --primary: #1C8382;
  --support: #4B7F7F;
  --accent: #D22DA4;
  --bg: #FFFFFF;
  --text: #111111;
  --muted: #595959;
  --on-primary: #FFFFFF;
  --danger: #B3261E;
  --card: #F0F6F6;
}
@media (prefers-color-scheme: dark) {
  :root {
    --primary: #2DD2D0;
    --support: #5FA1A0;
    --accent: #D53AA9;
    --bg: #111111;
    --text: #EEEEEE;
    --muted: #A0A0A0;
    --on-primary: #111111;
    --danger: #FF8A80;
    --card: #1A1D1D;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, sans-serif; }
.wrap { max-width: 42rem; margin: 0 auto; padding: 1rem; }
h1, h2 { color: var(--primary); line-height: 1.2; }
h1 { margin-bottom: .25rem; }
h2 { margin-top: 2rem; font-size: 1.2rem; }
a { color: var(--primary); }
nav { display: flex; flex-wrap: wrap; gap: .5rem 1rem; padding-bottom: .75rem; border-bottom: 1px solid var(--support); }
nav .who { margin-left: auto; color: var(--muted); }
.notice { border-left: 4px solid var(--accent); padding: .5rem .75rem; background: var(--card); margin: 1rem 0; }
.error { border-left: 4px solid var(--danger); padding: .5rem .75rem; background: var(--card); margin: 1rem 0; color: var(--danger); }
.badge { border: 2px solid var(--accent); border-radius: .3rem; padding: 0 .4rem; font-size: .85rem; margin-left: .5rem; white-space: nowrap; }
.muted { color: var(--muted); }
.when { font-size: 1.1rem; margin: 0; }
.message { border-left: 4px solid var(--support); padding-left: .75rem; margin: 1rem 0; white-space: pre-wrap; }
.pre { white-space: pre-wrap; }
button, .button { font: inherit; background: var(--primary); color: var(--on-primary); border: 0; border-radius: .4rem; padding: .5rem .9rem; cursor: pointer; text-decoration: none; display: inline-block; }
button.secondary, .button.secondary { background: transparent; color: var(--primary); border: 2px solid var(--primary); }
button.danger { background: transparent; color: var(--danger); border: 2px solid var(--danger); }
button.small { padding: .15rem .5rem; font-size: .9rem; }
input[type=text], input[type=number], input[type=date], input[type=time], textarea { font: inherit; color: var(--text); background: var(--bg); border: 2px solid var(--support); border-radius: .4rem; padding: .45rem .6rem; width: 100%; max-width: 100%; }
input[type=number] { width: 6rem; }
input[type=date], input[type=time] { width: auto; min-width: 11rem; }
textarea { min-height: 5rem; }
label { display: block; margin: .9rem 0 .25rem; }
fieldset { border: 0; padding: 0; margin: .9rem 0 0; }
legend { padding: 0; margin-bottom: .25rem; }
label.choice { display: inline-flex; gap: .4rem; align-items: center; margin: 0 1rem .25rem 0; }
.row { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.row input[type=text] { flex: 1 1 14rem; width: auto; }
table { width: 100%; border-collapse: collapse; margin: .5rem 0; }
th, td { text-align: left; padding: .5rem .4rem; border-bottom: 1px solid var(--support); vertical-align: top; }
th { color: var(--muted); font-weight: 600; font-size: .85rem; }
.table-scroll { overflow-x: auto; }
ul.plain { list-style: none; padding: 0; margin: .5rem 0; }
ul.plain li { padding: .4rem 0; border-bottom: 1px solid var(--support); }
.inline { display: inline; }
dl.counts { display: grid; grid-template-columns: max-content 1fr; gap: .15rem 1rem; margin: .5rem 0; }
dl.counts dt { color: var(--muted); }
dl.counts dd { margin: 0; }
#version { margin-top: 3rem; font-size: .75rem; color: var(--muted); }
`;

const CLIENT_JS = `
for (const b of document.querySelectorAll('button[data-copy]')) {
  b.addEventListener('click', async () => {
    const input = document.getElementById(b.dataset.copy);
    input.select();
    try { await navigator.clipboard.writeText(input.value); b.textContent = 'Copied'; } catch { b.textContent = 'Press Ctrl+C to copy'; }
  });
}
const tz = document.querySelector('input[data-tz-default]');
if (tz && !tz.dataset.touched) { try { tz.value = Intl.DateTimeFormat().resolvedOptions().timeZone || tz.value; } catch {} }
if (tz) tz.addEventListener('input', () => { tz.dataset.touched = '1'; });
`;

export interface Flash {
  notice?: string;
  error?: string;
}

export interface LayoutOpts {
  title: string;
  body: Html;
  host?: string; // signed-in username: shows the host navigation
  flash?: Flash;
}

export function layout(o: LayoutOpts): string {
  const nav = o.host
    ? h`<nav aria-label="Party">
        <a href="/party-post/">Your parties</a>
        <a href="/party-post/new">New party</a>
        <a href="/account/">Account</a>
        <span class="who">${o.host}</span>
      </nav>`
    : h``;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="referrer" content="same-origin">
<title>${esc(o.title)}</title>
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
${nav.s}
${o.flash?.notice ? `<p class="notice" role="status">${esc(o.flash.notice)}</p>` : ""}
${o.flash?.error ? `<p class="error" role="alert">${esc(o.flash.error)}</p>` : ""}
<main>
${o.body.s}
</main>
<p id="version">${VERSION}</p>
</div>
<script type="module">${CLIENT_JS}</script>
</body>
</html>`;
}

// ---- shared formatting ----

/** `2026-12-20T19:00` as `Sunday, December 20, 2026 at 7:00 PM`, read as wall-clock time in the party's zone. */
export function localText(local: string): string {
  const [d, t] = local.split("T");
  const [y, mo, da] = d.split("-").map(Number);
  const [hh, mi] = t.split(":").map(Number);
  return new Date(Date.UTC(y, mo - 1, da, hh, mi)).toLocaleString("en-US", { timeZone: "UTC", dateStyle: "full", timeStyle: "short" });
}

const dayText = (day: string) => {
  const [y, mo, da] = day.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, da)).toLocaleDateString("en-US", { timeZone: "UTC", dateStyle: "long" });
};

const atText = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";

const RESPONSE_LABEL = { yes: "Going", maybe: "Maybe", no: "Can't go" } as const;

export function whenLine(ev: Pick<EventRow, "starts_local" | "ends_local" | "tz">): Html {
  const end = ev.ends_local ? h` until ${localText(ev.ends_local)}` : h``;
  return h`<p class="when">${localText(ev.starts_local)}${end} <span class="muted">(${ev.tz})</span></p>`;
}

export interface Tally {
  yesReplies: number;
  yesPeople: number;
  maybeReplies: number;
  maybePeople: number;
  noReplies: number;
}

export function tally(guests: GuestRow[]): Tally {
  const t: Tally = { yesReplies: 0, yesPeople: 0, maybeReplies: 0, maybePeople: 0, noReplies: 0 };
  for (const g of guests) {
    if (g.response === "yes") (t.yesReplies++, (t.yesPeople += g.party_size));
    else if (g.response === "maybe") (t.maybeReplies++, (t.maybePeople += g.party_size));
    else t.noReplies++;
  }
  return t;
}

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

// ---- host pages ----

export function hostList(events: EventRow[]): Html {
  const rows = events.map(
    (e) => h`<li><a href="/party-post/${e.id}">${e.title}</a>${e.closed ? h`<span class="badge">RSVPs closed</span>` : ""}<br>
      <span class="muted">${localText(e.starts_local)}</span></li>`,
  );
  return h`<h1>Your parties</h1>
    ${events.length ? h`<ul class="plain">${rows}</ul>` : h`<p>You have no parties yet. <a href="/party-post/new">Create one</a> to get an invitation link.</p>`}
    ${events.length ? h`<p><a class="button" href="/party-post/new">New party</a></p>` : ""}`;
}

export interface FormValues {
  title: string;
  starts_date: string;
  starts_time: string;
  ends_date: string;
  ends_time: string;
  tz: string;
  place: string;
  description: string;
  host_message: string;
  rsvp_deadline: string;
  max_party: string;
}

export const EMPTY_FORM: FormValues = {
  title: "",
  starts_date: "",
  starts_time: "",
  ends_date: "",
  ends_time: "",
  tz: "UTC",
  place: "",
  description: "",
  host_message: "",
  rsvp_deadline: "",
  max_party: "4",
};

export function formValuesOf(e: EventRow): FormValues {
  const [startsDate, startsTime] = e.starts_local.split("T");
  const [endsDate, endsTime] = e.ends_local ? e.ends_local.split("T") : ["", ""];
  return {
    title: e.title,
    starts_date: startsDate,
    starts_time: startsTime,
    ends_date: endsDate,
    ends_time: endsTime,
    tz: e.tz,
    place: e.place,
    description: e.description,
    host_message: e.host_message,
    rsvp_deadline: e.rsvp_deadline ?? "",
    max_party: String(e.max_party),
  };
}

/** `isNew` also fills the time zone from the browser; an existing party keeps the zone it was saved with. */
export function eventForm(v: FormValues, action: string, submit: string, cancelHref: string, isNew = false): Html {
  // novalidate: the server checks every field and says which one is wrong in a message at the top, which a
  // browser's brief hint on one field cannot match (an unfinished date looks filled in on a phone).
  return h`<form method="post" action="${action}" novalidate>
    <label for="title">Title</label>
    <input id="title" name="title" type="text" required maxlength="100" value="${v.title}">
    <label for="starts_date">Start date</label>
    <input id="starts_date" name="starts_date" type="date" required value="${v.starts_date}">
    <label for="starts_time">Start time</label>
    <input id="starts_time" name="starts_time" type="time" required value="${v.starts_time}">
    <label for="ends_date">End date (optional)</label>
    <input id="ends_date" name="ends_date" type="date" value="${v.ends_date}">
    <label for="ends_time">End time (optional)</label>
    <input id="ends_time" name="ends_time" type="time" value="${v.ends_time}">
    <p class="muted">An end time with no end date ends the same day. Calendars show two hours when there is no end.</p>
    <label for="tz">Time zone</label>
    <input id="tz" name="tz" type="text" required maxlength="60" value="${v.tz}"${isNew ? raw(" data-tz-default") : ""}>
    <label for="place">Place (optional)</label>
    <input id="place" name="place" type="text" maxlength="300" value="${v.place}">
    <label for="description">Details (optional)</label>
    <textarea id="description" name="description" maxlength="2000">${v.description}</textarea>
    <label for="host_message">Message to guests (optional)</label>
    <textarea id="host_message" name="host_message" maxlength="300">${v.host_message}</textarea>
    <label for="rsvp_deadline">Reply by (optional)</label>
    <input id="rsvp_deadline" name="rsvp_deadline" type="date" value="${v.rsvp_deadline}">
    <label for="max_party">Most people one reply can cover</label>
    <input id="max_party" name="max_party" type="number" min="1" max="20" required value="${v.max_party}">
    <p class="row"><button type="submit">${submit}</button> <a href="${cancelHref}">Cancel</a></p>
  </form>`;
}

export interface HostDetail {
  ev: EventRow;
  link: string;
  guests: GuestRow[];
  comments: CommentRow[];
  opens: OpenStats;
}

export function hostDetail(d: HostDetail): Html {
  const { ev, guests, comments, opens } = d;
  const t = tally(guests);
  const base = `/party-post/${ev.id}`;
  const guestRows = guests.map(
    (g) => h`<tr><td>${g.name}</td><td>${RESPONSE_LABEL[g.response]}</td><td>${g.response === "no" ? "" : g.party_size}</td><td class="muted">${atText(g.updated_at)}</td>
      <td><form method="post" action="${base}/guests/${g.id}/remove" class="inline"><button class="danger small" type="submit">Remove</button></form></td></tr>`,
  );
  const commentRows = comments.map(
    (c) => h`<li><strong>${c.guest_name}</strong> <span class="muted">${atText(c.created_at)}</span>
      <form method="post" action="${base}/comments/${c.id}/remove" class="inline"><button class="danger small" type="submit">Remove</button></form>
      <div class="pre">${c.body}</div></li>`,
  );
  return h`<h1>${ev.title}${ev.closed ? h`<span class="badge">RSVPs closed</span>` : ""}</h1>
    ${whenLine(ev)}
    ${ev.place ? h`<p>${ev.place}</p>` : ""}
    <p><a href="${base}/edit">Edit details</a></p>

    <h2>Invitation link</h2>
    <p>Anyone with this link can see the party and reply. Send it in a message or group chat.</p>
    <div class="row">
      <input id="link" type="text" readonly value="${d.link}" aria-label="Invitation link">
      <button type="button" data-copy="link">Copy link</button>
    </div>
    <div class="row" style="margin-top:.5rem">
      <form method="post" action="${base}/${ev.closed ? "reopen" : "close"}"><button class="secondary" type="submit">${ev.closed ? "Reopen replies" : "Close replies"}</button></form>
      <form method="post" action="${base}/rotate"><button class="secondary" type="submit">Make a new link</button></form>
    </div>
    <p class="muted">A new link stops the old one working. Send the new one to anyone who still needs it.</p>

    <h2>Replies</h2>
    <dl class="counts">
      <dt>Going</dt><dd>${people(t.yesPeople)} in ${t.yesReplies} ${t.yesReplies === 1 ? "reply" : "replies"}</dd>
      <dt>Maybe</dt><dd>${people(t.maybePeople)} in ${t.maybeReplies} ${t.maybeReplies === 1 ? "reply" : "replies"}</dd>
      <dt>Can't go</dt><dd>${t.noReplies} ${t.noReplies === 1 ? "reply" : "replies"}</dd>
      <dt>Opened</dt><dd>${opens.total} ${opens.total === 1 ? "time" : "times"} by about ${opens.unique} ${opens.unique === 1 ? "browser" : "browsers"}${opens.lastAt ? h`, last ${atText(opens.lastAt)}` : ""}</dd>
    </dl>
    <p class="muted">Opens are counted per browser, so one person on two devices counts twice. Link previews and your own views are not counted.</p>
    ${guests.length ? h`<div class="table-scroll"><table><thead><tr><th>Name</th><th>Reply</th><th>People</th><th>Updated</th><th></th></tr></thead><tbody>${guestRows}</tbody></table></div>` : h`<p>No replies yet.</p>`}

    <h2>Comments</h2>
    ${comments.length ? h`<ul class="plain">${commentRows}</ul>` : h`<p>No comments yet.</p>`}

    <h2>Delete this party</h2>
    <form method="post" action="${base}/delete">
      <label class="choice"><input type="checkbox" name="confirm" value="yes" required> Delete this party with all its replies and comments</label>
      <p><button class="danger" type="submit">Delete party</button></p>
    </form>`;
}

// ---- guest pages ----

export interface GuestView {
  ev: EventRow;
  token: string;
  guests: GuestRow[];
  comments: CommentRow[];
  me: GuestRow | null;
  /** Why replies are shut, or null when open. */
  shut: string | null;
  /** Re-shown form values after a validation error. */
  draft?: { name: string; response: string; size: string; comment?: string };
}

export function guestPage(v: GuestView): Html {
  const { ev, guests, comments, me } = v;
  const base = `/party-post/i/${v.token}`;
  const t = tally(guests);
  const groups = (["yes", "maybe", "no"] as const)
    .map((r) => ({ r, list: guests.filter((g) => g.response === r) }))
    .filter((g) => g.list.length)
    .map(
      (g) => h`<dt>${RESPONSE_LABEL[g.r]}</dt><dd>${g.list.map((x, i) => h`${i ? ", " : ""}${x.name}${g.r !== "no" && x.party_size > 1 ? ` (${x.party_size})` : ""}`)}</dd>`,
    );
  const draftName = v.draft?.name ?? me?.name ?? "";
  const draftResponse = v.draft?.response ?? me?.response ?? "yes";
  const draftSize = v.draft?.size ?? String(me && me.response !== "no" ? me.party_size : 1);
  const choice = (value: "yes" | "maybe" | "no") =>
    h`<label class="choice"><input type="radio" name="response" value="${value}"${draftResponse === value ? raw(" checked") : ""}> ${RESPONSE_LABEL[value]}</label>`;
  const rsvp = v.shut
    ? h`<p class="notice">${v.shut}</p>`
    : h`<form method="post" action="${base}/rsvp">
        <label for="name">Your name</label>
        <input id="name" name="name" type="text" required maxlength="60" autocomplete="name" value="${draftName}">
        <fieldset><legend>Can you come?</legend>${choice("yes")}${choice("maybe")}${choice("no")}</fieldset>
        <label for="size">How many people, including you</label>
        <input id="size" name="size" type="number" min="1" max="${ev.max_party}" required value="${draftSize}">
        <p><button type="submit">${me ? "Update reply" : "Send reply"}</button></p>
      </form>`;
  const commentList = comments.map(
    (c) => h`<li><strong>${c.guest_name}</strong> <span class="muted">${atText(c.created_at)}</span><div class="pre">${c.body}</div></li>`,
  );
  const commentForm = v.shut
    ? ""
    : me
      ? h`<form method="post" action="${base}/comment">
          <label for="body">Add a comment as ${me.name}</label>
          <textarea id="body" name="body" required maxlength="500">${v.draft?.comment ?? ""}</textarea>
          <p><button type="submit">Post comment</button></p>
        </form>`
      : h`<p class="muted">Reply above to add a comment.</p>`;
  const cal = { id: ev.id, title: ev.title, startsLocal: ev.starts_local, endsLocal: ev.ends_local, tz: ev.tz, place: ev.place, description: ev.description };
  return h`<h1>${ev.title}</h1>
    ${whenLine(ev)}
    ${ev.place ? h`<p>${ev.place}</p>` : ""}
    ${ev.description ? h`<p class="pre">${ev.description}</p>` : ""}
    ${ev.host_message ? h`<p class="message">${ev.host_message}</p>` : ""}
    <p class="row"><a class="button secondary" href="${base}/event.ics">Add to calendar</a> <a href="${googleCalendarUrl(cal)}" rel="noopener noreferrer">Google Calendar</a></p>
    ${ev.rsvp_deadline ? h`<p class="muted">Please reply by ${dayText(ev.rsvp_deadline)}.</p>` : ""}

    <h2>${me ? "Your reply" : "Reply"}</h2>
    ${rsvp}

    <h2>Who is coming</h2>
    ${guests.length ? h`<p>${people(t.yesPeople)} going${t.maybePeople ? `, ${people(t.maybePeople)} maybe` : ""}.</p><dl class="counts">${groups}</dl>` : h`<p>No replies yet.</p>`}

    <h2>Comments</h2>
    ${comments.length ? h`<ul class="plain">${commentList}</ul>` : h`<p>No comments yet.</p>`}
    ${commentForm}`;
}

export function messagePage(title: string, text: string): Html {
  return h`<h1>${title}</h1><p>${text}</p>`;
}
