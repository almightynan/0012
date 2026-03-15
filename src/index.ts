/// <reference types="@cloudflare/workers-types/latest" />
import { routeAgentRequest } from "agents";
import { ChatAgent } from "./agent";

// wrangler needs this exported to find the DO class
export { ChatAgent };

export interface Env {
  AI: Ai;
  ChatAgent: DurableObjectNamespace;
  SESSIONS_KV: KVNamespace;
  ASSETS: Fetcher;
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);

    /*
     * any request to /agents/* gets handed off to the agents SDK. it figures out
     * which DO instance to route to based on the URL and handles the WebSocket
     * upgrade for real-time streaming
     */
    if (url.pathname.startsWith("/agents")) {
      const agentRes = await routeAgentRequest(req, env);
      if (agentRes) return agentRes;
    }

    /*
     * /api/sessions is a small REST API backed by KV. stores session titles
     * and ordering so the sidebar persists across reloads. actual chat
     * messages live in the DO's SQLite, not here.
     */
    if (url.pathname.startsWith("/api/sessions")) {
      return handleSessionsApi(req, env);
    }

    // static assets from the vite build
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;

async function handleSessionsApi(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const headers = { "Content-Type": "application/json" };

  // all KV keys are prefixed with userId so sessions are scoped per user
  const userId = req.headers.get("x-user-id");
  if (!userId) return new Response("missing user id", { status: 400 });

  const prefix = `${userId}:`;

  // list all sessions: KV.list() returns keys, then we fetch each value
  if (req.method === "GET" && url.pathname === "/api/sessions") {
    const list = await env.SESSIONS_KV.list({ prefix });
    const sessions = await Promise.all(
      list.keys.map(async (k) => {
        const val = await env.SESSIONS_KV.get(k.name, "json");
        return val;
      })
    );
    return new Response(JSON.stringify(sessions.filter(Boolean)), { headers });
  }

  // upsert a session, called when a new chat is created or renamed
  const putMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)$/);
  if (req.method === "PUT" && putMatch) {
    const id = putMatch[1];
    const body = await req.json<{ title: string; updatedAt: number }>();
    await env.SESSIONS_KV.put(`${prefix}${id}`, JSON.stringify({ id, ...body }));
    return new Response(JSON.stringify({ ok: true }), { headers });
  }

  // delete from KV, DO data stays until it expires on its own
  const delMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)$/);
  if (req.method === "DELETE" && delMatch) {
    const id = delMatch[1];
    await env.SESSIONS_KV.delete(`${prefix}${id}`);
    return new Response(JSON.stringify({ ok: true }), { headers });
  }

  return new Response("not found", { status: 404 });
}
