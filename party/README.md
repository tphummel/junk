# Party

Party invitations on a Cloudflare Worker, served at `https://junk.tomhummel.com/party/`. A signed-in host creates an event and shares one link; guests RSVP and leave a note without an account. Status: design, not built yet.

Pages depend on live data, so they are Worker-rendered ([ADR 0006](../adr/0006-worker-routes.md)). Hosts' data is owner-scoped ([ADR 0007](../adr/0007-server-data.md)); guest writes are the first public writes to that data. Procedure: the [`new-api` skill](../skill/new-api/SKILL.md), Worker-rendered pages.

Where the code lives: the Worker is one deploy ([ADR 0001](../adr/0001-site-delivery.md)), so the code is `api/party.ts` and `api/party-lib/`, mounted at `/party/` with no `web/party/` directory. This folder holds the design and notes only.

## Decisions

1. **Worker-rendered at `/party/`**, one sub-app `api/party.ts` with helpers in `api/party-lib/`. No `web/party/` directory; `/party` and `/party/*` join `run_worker_first`.
2. **Hosts are any signed-in account.** Host routes (`/party/`, `/party/new`, `/party/<id>/...`) call `requireUser` and look parties up by `user_id` and id together; another host's party is `404`.
3. **Guests use a capability link,** `/party/i/<token>`: 128 bits from `crypto.getRandomValues`, base64url, stored only as a SHA-256 hash. Holding the link is the permission. The host can rotate the token, which kills the old link, and can close RSVPs.
4. **Guest writes are the one exception to ADR 0007's "no cross-user writes".** A guest can add or change only their own RSVP and comments on the one party the link names, proven by a per-guest edit cookie (random secret, hash stored). A guest can never read another party, other guests' edit secrets or any host data. ADR 0007 point 4 gets amended to say so when this is built.
5. **Guest pages are public but not indexed:** `no-store`, `X-Robots-Tag: noindex`, `Referrer-Policy: no-referrer`. Guest writes keep the same-origin check; there is no CORS.
6. **Storage is shared D1** with `app_party_` tables and a numbered migration. Every host statement carries `user_id`; every guest statement carries the party id derived from the token.
7. **Caps** (documented in `api/party.ts`): 20 parties per host, 200 guests and 500 comments per party, comment 500 characters. Past a cap the answer is `429`.
8. **Export and delete** are registered with `registerUserData`: a host's parties, guests (names, responses, comments) and no tokens or secrets. Delete removes all of the host's parties and their guest data.
9. **Open counts:** each invitation view is counted per viewer cookie in `app_party_opens` and shown to the host as opens and estimated unique viewers. No IP or User-Agent is stored; link-preview fetchers are not counted.
10. **No automatic deletion.** A party lives until the host or account deletes it.
11. **Calendar:** `/party/i/<token>/event.ics` returns an `.ics` file for the party.
12. **Tests** cover host isolation, signed-out redirect, token handling (wrong, rotated, closed), guest scoping, escaping, cross-site `403`, caps, `no-store` and export/delete and open counting (preview bots, host views, cap).

## Consequences

- Anyone with the link can RSVP, and a leaked link must be rotated. Names are unverified.
- Guest data is retained until the host deletes the party or account; nothing expires.
- Open counts are estimates: cookies reset and look-alike bots count.
- Public write routes are abuse-prone; caps limit damage but there is no per-IP rate limit in v1.
- Wrong tokens return the same page as unknown tokens, so links cannot be probed for existence.

## Alternatives considered

- **Per-guest personal links.** Better tracking, much more host effort. Considered again and declined: the tool sends nothing, so the host would paste each link by hand, and a forwarded link would let someone RSVP as the named guest. One shared link stays.
- **Guests sign in.** Fits ADR 0007 untouched but loses most guests.
- **Static page plus JSON API.** Two routes, client rendering and no server-side `noindex` control.

## Scope (v1)

- Host: create, edit and delete a party (title, start time and time zone, optional end, place, description, host message, RSVP deadline, plus-one/party-size limit); see the guest list with RSVP counts and how many times the invitation was opened; copy, rotate or close the link; remove a guest or comment.
- Guest: open the link (counted, see Open counts), see the details and who is coming, RSVP yes / no / maybe with name and party size, edit that RSVP later, post a short comment, add to calendar.
- Out of scope: email or SMS sending, bring-lists, photos, recurring events, per-guest links, per-IP rate limits, automatic expiry.

## Files

| File | What |
| --- | --- |
| `api/party.ts` | Hono sub-app, top comment states store, caps, export/delete; registers user data |
| `api/party-lib/db.ts` | The only module with SQL; every function takes the owner or party id |
| `api/party-lib/pages.ts` | Page templates using `api/auth-lib/html.ts` |
| `api/party-lib/ics.ts` | `.ics` builder (escaping, folding, UTC times) |
| `api/party-lib/token.ts` | Token and edit-secret generation and hashing |
| `api/party.test.mjs` | Tests, using the D1 shim in `api/auth-lib/testing.mjs` |

## Routes

| Method and path | Who | Result |
| --- | --- | --- |
| `GET /party/` | host | their parties; signed out redirects to `/account/` |
| `GET /party/new`, `POST /party/new` | host | form; create, `303` to the party |
| `GET /party/<id>` | host | details, guest list, comments, link controls |
| `POST /party/<id>/edit` `/rotate` `/close` `/delete` | host | change, `303` back with a notice key |
| `POST /party/<id>/guests/<gid>/remove`, `.../comments/<cid>/remove` | host | moderation |
| `GET /party/i/<token>` | link | invitation and RSVP form |
| `POST /party/i/<token>/rsvp` | link | create or update this guest's RSVP; sets the edit cookie |
| `POST /party/i/<token>/comment` | link | add a comment (needs an RSVP name) |
| `GET /party/i/<token>/event.ics` | link | calendar file |

Host ids are random 12-character ids, not sequential. Guests never see host ids.

## Data (migration `NNNN_party`)

- `app_party_events(id, user_id, title, starts_at, ends_at, tz, place, description, host_message, rsvp_deadline, max_party, token_hash, closed, created_at, updated_at)`; index on `user_id`, unique on `token_hash`.
- `app_party_guests(id, event_id, name, response, party_size, secret_hash, created_at, updated_at)`.
- `app_party_comments(id, event_id, guest_id, body, created_at)`.
- `app_party_opens(event_id, viewer_id, first_at, last_at, opens)`, primary key `(event_id, viewer_id)`.
- Times are stored as UTC ISO strings plus the IANA zone, and shown in that zone.
- Guest edit cookie: `party_g_<eventId>` = `<guestId>.<secret>`, `HttpOnly; Secure; SameSite=Lax; Path=/party/i/<token>`, 1 year. Losing it means submitting a new RSVP; the host can remove duplicates.

## Open counts

- Each `GET /party/i/<token>` that renders the invitation counts as an open. The page sets a `party_v_<eventId>` cookie holding a random viewer id (same attributes as the edit cookie) and upserts that viewer's row. The host sees total opens, unique viewers and the last open time.
- Unique viewers are an estimate: a new browser or cleared cookies counts as a new viewer, and one person on two devices counts twice. The host page says so.
- `HEAD` requests, and well-known link-preview fetchers (by User-Agent) are not counted, so pasting the link into a chat does not inflate it. Bots that look like browsers cannot be told apart.
- Cap: 2000 viewer rows per party. Past it, only a running total on the event row is incremented. Opens by the signed-in host are not counted.
- No IP address or User-Agent is stored. Opens are listed in the export as counts, not viewers, and deleted with the party.

## Validation

Title 1-100 characters; place and host message 0-300; description 0-2000; name 1-60; comment 1-500; party size 1 to `max_party`; response one of yes, no, maybe. An RSVP after the deadline or on a closed party is refused with a page at status `403`. Errors re-render the form with fixed text.

## Look

A random seed per [ADR 0003](../adr/0003-look.md), light and dark, one accent for the RSVP action. Copy is plain and task-focused ([ADR 0004](../adr/0004-interface.md)); show `#version`.

## Build order

1. Migration, `db.ts`, token helpers, isolation tests.
2. Host pages and routes, `requireUser`, `run_worker_first`, `api/index.ts` registration, `web/index.html` entry.
3. Guest invitation, RSVP, edit cookie, comments.
4. `.ics`, export/delete registration, caps.
5. Amend ADR 0007 point 4 for the guest-write exception, run `npm run types && npm run typecheck && npm test`, try with `npm run dev`.

## Open questions

None. Decided: opens are counted in v1; parties are never deleted automatically, only by the host or with the account.
