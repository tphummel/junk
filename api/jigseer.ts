// jigseer: hosted Jigseer, Worker-rendered at /jigseer/ (ADR 0006). Plan and status: api/jigseer/README.md.
//   Phase 1: GET /status, GET /health. Pages and writes come in later phases.
//
// Store: shared D1, tables app_jigseer_* (migration 0003). The app is anonymous: a puzzle is reached by its short code,
//   so rows carry no user_id and it does not register with registerUserData. See "Open decisions" in the README.
import { Hono } from "hono";
import { sameOriginWrites, schemaReady, type Env } from "./auth-lib/session.ts";

const app = new Hono<Env>();

app.use("*", sameOriginWrites);
app.use("*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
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
