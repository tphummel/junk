// jigseer: hosted Jigseer, Worker-rendered at /jigseer/ (ADR 0006). Plan and status: api/jigseer/README.md.
//   Phase 1: GET /status, GET /health. Pages and writes come in later phases.
//
// Store: shared D1, tables app_jigseer_* (migrations 0003, 0004). A puzzle is named by a random UUID and owned by the signed-in
//   account that created it. Creating, listing and deleting puzzles need that account (signed-out visitors go to
//   /account/login); only the owner can delete one. Anyone holding the puzzle's link, signed in or not, can read it and add or
//   change its hits, notes and piece count. A non-owner's delete is refused with 403.
// Caps: 20 puzzles per account (429); phase 2 adds per-puzzle caps (name 100, notes 2,000, player name 40, 20 players, 20,000
//   hits, answering 413 or 429).
// Export and delete (ADR 0007): an account's puzzles with their hits (player, count, times; no IP addresses or user agents);
//   delete removes all of the account's puzzles and their hits. Puzzles other people own are untouched.
import { Hono } from "hono";
import { sameOriginWrites, schemaReady, type Env } from "./auth-lib/session.ts";
import { registerUserData } from "./auth-lib/user-data.ts";
import * as db from "./jigseer/db.ts";
import { parsePuzzleId } from "./jigseer/id.ts";
import { clientKey, sameOriginHandshake, writeLimited, type LiveEnv } from "./jigseer/live.ts";

registerUserData({
  name: "jigseer",
  export: (env, userId) => db.exportForUser(env.DB, userId),
  delete: (env, userId) => db.deleteAllForUser(env.DB, userId),
});

type JigseerEnv = { Bindings: Env["Bindings"] & Partial<LiveEnv>; Variables: Env["Variables"] };

const app = new Hono<JigseerEnv>();

app.use("*", sameOriginWrites);
// Anonymous writes: about one per second per client (JIGSEER_WRITES, wrangler.jsonc). Reads are not limited.
app.use("*", async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD" && (await writeLimited(c.env, clientKey(c.req.raw)))) {
    c.header("Retry-After", "1");
    return c.text("Too many requests. Wait a second and try again.", 429);
  }
  await next();
});
app.use("*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
  // The link is the secret: keep pages out of search indexes and out of Referer headers sent to other sites.
  c.header("X-Robots-Tag", "noindex");
  c.header("Referrer-Policy", "same-origin");
});

app.get("/status", (c) => c.json({ status: "ok" }));

app.get("/health", schemaReady, async (c) => {
  let healthy = false;
  try {
    const row = await c.env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
    healthy = row?.ok === 1;
  } catch {
    healthy = false;
  }
  const cf = (c.req.raw as { cf?: { colo?: string } }).cf;
  return c.json(
    {
      status: healthy ? "ok" : "error",
      database: { healthy },
      colo: cf?.colo ?? null,
      timestamp: new Date().toISOString(),
    },
    healthy ? 200 : 500,
  );
});

// GET /p/:id/live: WebSocket for live refreshes, forwarded to the puzzle's room once the puzzle is known to exist.
// A malformed id and an unknown id are the same 404. The room sends "refresh" messages; it never sends puzzle data.
app.get("/p/:id/live", schemaReady, async (c) => {
  const id = parsePuzzleId(c.req.param("id"));
  const known = id ? await db.findPuzzle(c.env.DB, id) : null;
  if (!id || !known) return c.text("Not found", 404);
  if (!sameOriginHandshake(c.req.raw)) return c.text("Forbidden", 403);
  if (c.req.header("Upgrade") !== "websocket" || !c.env.JIGSEER_ROOM) return c.text("Expected a WebSocket", 426);
  return c.env.JIGSEER_ROOM.getByName(id).fetch(c.req.raw);
});

export default app;
