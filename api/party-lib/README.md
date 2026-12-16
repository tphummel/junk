# Party: design

Decisions: [ADR 0011](../../adr/0011-party-invitations.md). Procedure: [`new-api`](../../skill/new-api/SKILL.md) (Worker-rendered pages).

## Scope (v1)

- Host: create, edit and delete a party (title, start time and time zone, optional end, place, description, host message, RSVP deadline, plus-one/party-size limit); see the guest list with counts; copy, rotate or close the link; remove a guest or comment.
- Guest: open the link, see the details and who is coming, RSVP yes / no / maybe with name and party size, edit that RSVP later, post a short comment, add to calendar.
- Out of scope: email or SMS sending, bring-lists, photos, recurring events, per-guest links, per-IP rate limits.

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
- Times are stored as UTC ISO strings plus the IANA zone, and shown in that zone.
- Guest edit cookie: `party_g_<eventId>` = `<guestId>.<secret>`, `HttpOnly; Secure; SameSite=Lax; Path=/party/i/<token>`, 1 year. Losing it means submitting a new RSVP; the host can remove duplicates.

## Validation

Title 1-100 characters; place and host message 0-300; description 0-2000; name 1-60; comment 1-500; party size 1 to `max_party`; response one of yes, no, maybe. An RSVP after the deadline or on a closed party is refused with a page at status `403`. Errors re-render the form with fixed text.

## Look

A random seed per [ADR 0003](../../adr/0003-look.md), light and dark, one accent for the RSVP action. Copy is plain and task-focused ([ADR 0004](../../adr/0004-interface.md)); show `#version`.

## Build order

1. Migration, `db.ts`, token helpers, isolation tests.
2. Host pages and routes, `requireUser`, `run_worker_first`, `api/index.ts` registration, `web/index.html` entry.
3. Guest invitation, RSVP, edit cookie, comments.
4. `.ics`, export/delete registration, caps.
5. Amend ADR 0007 point 4, add 0011 to the ADR index, run `npm run types && npm run typecheck && npm test`, try with `npm run dev`.

## Open questions

- Should the host see "opened" counts? (Not in v1; it needs a view table.)
- Retention: delete a party automatically some time after it ends?
