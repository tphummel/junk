import { Hono } from "hono";
import type { Context } from "hono";

const app = new Hono();

const THROWS = ["rock", "paper", "scissors"] as const;

// Each bot is GET /api/rps-bot/<name> -> { "throw": "rock" | "paper" | "scissors", "timestamp": <ms>, "id": <cf-ray | null> }
// timestamp is the Worker time in ms; id is the Cloudflare request id (cf-ray), also sent as X-Request-Id.
// A bot picks its throw from the Worker time in ms and the request id.
type Bot = (timestamp: number, rayId: string | undefined) => (typeof THROWS)[number];

// Simple string hash (FNV-1a) so a request id maps to a stable number.
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

const BOTS: Record<string, Bot> = {
  // The current time in ms, modulo 3.
  calvin: (t) => THROWS[t % 3],
  // Rock on even seconds, paper on odd seconds.
  hobbes: (t) => (Math.floor(t / 1000) % 2 === 0 ? "rock" : "paper"),
  // Hash of the request id, modulo 3 (time in ms when there is no id).
  susie: (t, ray) => THROWS[ray ? hash(ray) % 3 : t % 3],
  // Always rock.
  moe: () => "rock",
  // Cycles rock, paper, scissors with the minute of the hour.
  rosalyn: (t) => THROWS[Math.floor(t / 60000) % 3],
};

function play(c: Context, bot: Bot) {
  const timestamp = Date.now();
  const rayId = c.req.header("cf-ray");
  if (rayId) c.header("X-Request-Id", rayId);
  c.header("Cache-Control", "no-store");
  return c.json({ throw: bot(timestamp, rayId), timestamp, id: rayId ?? null });
}

for (const [name, bot] of Object.entries(BOTS)) {
  app.get(`/${name}`, (c) => play(c, bot));
}

export default app;
