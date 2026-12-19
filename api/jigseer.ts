// jigseer: hosted Jigseer, Worker-rendered at /jigseer/ (ADR 0006). Plan and status: api/jigseer/README.md.
//   Phase 1: GET /status, GET /health. Pages and writes come in later phases.
//
// Store: shared D1, tables app_jigseer_* (migration 0003). Ownerless link data (ADR 0007 item 4b): a puzzle is named by a
//   random UUID; anyone with the link, signed in or not, can read it and add or change its hits, notes and piece count, but
//   nobody can delete a puzzle through the app (the site owner does, by hand). No user_id, so no registerUserData.
// Caps: none yet (phase 2 sets per-puzzle caps and a creation rate limit, answering 413 or 429).
import { Hono } from "hono";
import { sameOriginWrites, schemaReady, type Env } from "./auth-lib/session.ts";

const app = new Hono<Env>();

app.use("*", sameOriginWrites);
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

export default app;
