# 0011: Party invitations: Worker-rendered, host-owned, guests by link

- Status: Proposed
- Date: 2026-12-16

## Context

`/party/` lets a signed-in host create an event and share one link; guests RSVP and leave a note without an account. Pages depend on live data, so they are Worker-rendered ([ADR 0006](0006-worker-routes.md)). Hosts' data is owner-scoped ([ADR 0007](0007-server-data.md)); guest writes are the first public writes to that data. Design detail: [`api/party-lib/README.md`](../api/party-lib/README.md).

## Decision

1. **Worker-rendered at `/party/`**, one sub-app `api/party.ts` with helpers in `api/party-lib/`. No `web/party/` directory; `/party` and `/party/*` join `run_worker_first`.
2. **Hosts are any signed-in account.** Host routes (`/party/`, `/party/new`, `/party/<id>/...`) call `requireUser` and look parties up by `user_id` and id together; another host's party is `404`.
3. **Guests use a capability link,** `/party/i/<token>`: 128 bits from `crypto.getRandomValues`, base64url, stored only as a SHA-256 hash. Holding the link is the permission. The host can rotate the token, which kills the old link, and can close RSVPs.
4. **Guest writes are the one exception to ADR 0007's "no cross-user writes".** A guest can add or change only their own RSVP and comments on the one party the link names, proven by a per-guest edit cookie (random secret, hash stored). A guest can never read another party, other guests' edit secrets or any host data. ADR 0007 point 4 is amended to say so.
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

- **Per-guest personal links.** Better tracking, much more host effort.
- **Guests sign in.** Fits ADR 0007 untouched but loses most guests.
- **Static page plus JSON API.** Two routes, client rendering and no server-side `noindex` control.
