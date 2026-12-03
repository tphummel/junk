import { Hono } from "hono";
import account from "./account";
import auth from "./auth";
import goldenAnglePalette from "./golden-angle-palette";
import health from "./health";
import rpsBot from "./rps-bot";

const app = new Hono();

// Mount each app's sub-router under /api/<name>. Add one import + one line per app.
// Server-rendered account pages live at /account/ (trailing slash); bare /account redirects there.
app.get("/account", (c) => c.redirect("/account/", 301));
app.route("/account/", account);
app.route("/api/auth", auth);
app.route("/api/golden-angle-palette", goldenAnglePalette);
app.route("/api/health", health);
app.route("/api/rps-bot", rpsBot);

app.notFound((c) => c.json({ error: "not found" }, 404));

export default app;
