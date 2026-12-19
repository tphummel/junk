// One hibernating WebSocket room per puzzle (api/jigseer/README.md). It stores nothing: when a write lands, the Worker
// calls notify(), and every connected page is told to reload. The room is addressed only by the puzzle UUID, with
// env.JIGSEER_ROOM.getByName(id), after the Worker has checked the puzzle exists in D1.
import { DurableObject } from "cloudflare:workers";

/** Open pages per puzzle; past this a new page falls back to polling. */
export const MAX_SOCKETS = 50;

export class JigseerRoom extends DurableObject {
  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    // Answered without waking the object, so idle pages cost nothing.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  /** The Worker forwards `GET /p/:id/live` upgrades here. */
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response("Too many open pages", { status: 429 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Called through RPC after a hit or setting changed. `at` is the new latest update time (epoch ms). */
  notify(at: number): void {
    const message = JSON.stringify({ type: "refresh", at });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(message);
      } catch {
        // A socket that has gone away is cleaned up by webSocketClose.
      }
    }
  }

  webSocketMessage(): void {
    // Pages send nothing but "ping", which the auto-response handles.
  }

  webSocketClose(ws: WebSocket, code: number): void {
    ws.close(code === 1005 ? 1000 : code);
  }
}
