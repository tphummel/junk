// Worker-side helpers for the per-puzzle room and the anonymous write limit (api/jigseer/README.md).
// Kept free of `cloudflare:workers` imports so Node tests can load them with stub bindings.
export type LiveEnv = Pick<Cloudflare.Env, "JIGSEER_ROOM" | "JIGSEER_WRITES">;

/** One write per second per client, on average: the binding is configured as 10 per 10 seconds (wrangler.jsonc). */
export const clientKey = (req: Request): string => req.headers.get("cf-connecting-ip") ?? "unknown";

/** True when this client is over the write limit. A missing binding or a failing check lets the write through. */
export async function writeLimited(env: Partial<LiveEnv>, key: string): Promise<boolean> {
  if (!env.JIGSEER_WRITES) return false;
  try {
    const { success } = await env.JIGSEER_WRITES.limit({ key });
    return !success;
  } catch (err) {
    console.error("jigseer rate limit error", err instanceof Error ? err.message : err);
    return false;
  }
}

/** Tells every open page of the puzzle to reload. The write has already succeeded, so a failure here is only logged. */
export async function notifyRoom(env: Partial<LiveEnv>, puzzleId: string, at: number): Promise<void> {
  if (!env.JIGSEER_ROOM) return;
  try {
    await env.JIGSEER_ROOM.getByName(puzzleId).notify(at);
  } catch (err) {
    console.error("jigseer notify error", err instanceof Error ? err.message : err);
  }
}

/** A WebSocket handshake from another site is refused; same-origin and non-browser clients (no Origin) pass. */
export function sameOriginHandshake(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(req.url).host;
  } catch {
    return false;
  }
}
