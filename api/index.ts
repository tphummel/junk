import { Hono } from "hono";
import account from "./account";
import auth from "./auth";
import goldenAnglePalette from "./golden-angle-palette";
import health from "./health";
import jigseer from "./jigseer";
import { JigseerRoom } from "./jigseer/room";
import partyPost from "./party-post";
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
// Server-rendered hosted Jigseer lives at /jigseer/ (trailing slash); bare /jigseer redirects there.
app.get("/jigseer", (c) => c.redirect("/jigseer/", 301));
app.route("/jigseer/", jigseer);
// Server-rendered party invitations live at /party-post/ (trailing slash); bare /party-post redirects there.
app.get("/party-post", (c) => c.redirect("/party-post/", 301));
app.route("/party-post/", partyPost);

app.notFound((c) => c.json({ error: "not found" }, 404));

// Durable Object classes must be exported from the Worker's entry point.
export { JigseerRoom };

export default app;
