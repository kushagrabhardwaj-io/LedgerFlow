import { DurableObject } from "cloudflare:workers";

const BLOCKED_BOTS = [
  "gptbot",
  "chatgpt-user",
  "claudebot",
  "anthropic-ai",
  "ccbot",
  "bytespider",
  "perplexitybot",
  "google-extended",
  "sqlmap",
  "nikto",
  "masscan",
  "scrapy",
];

function isBlockedUserAgent(ua: string | null): boolean {
  if (!ua) return false;
  const lowered = ua.toLowerCase();
  return BLOCKED_BOTS.some((token) => lowered.includes(token));
}

function applyEdgeSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export class LedgerFlowContainer extends DurableObject {
  async fetch(request: Request): Promise<Response> {
    const container = this.ctx.container;
    if (!container.running) {
      container.start({ enableInternet: true });
    }

    const incomingUrl = new URL(request.url);
    const upstreamHeaders = new Headers(request.headers);
    upstreamHeaders.set("X-Forwarded-Proto", "https");
    upstreamHeaders.set("X-Forwarded-Host", incomingUrl.host);

    const upstream = await fetch(
      new Request(`http://localhost:8000${incomingUrl.pathname}${incomingUrl.search}`, {
        method: request.method,
        headers: upstreamHeaders,
        body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
        redirect: "manual",
      })
    );
    return applyEdgeSecurityHeaders(upstream);
  }
}

export default {
  async fetch(request: Request, env: { LedgerFlowContainer: DurableObjectNamespace }): Promise<Response> {
    const url = new URL(request.url);

    // Force HTTPS permanently at the Cloudflare edge
    if (url.protocol === "http:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
      url.protocol = "https:";
      return applyEdgeSecurityHeaders(Response.redirect(url.toString(), 301));
    }

    // Block aggressive AI/chatbot crawlers and scanners on API routes before waking the container
    if (url.pathname.startsWith("/api/") && isBlockedUserAgent(request.headers.get("User-Agent"))) {
      return applyEdgeSecurityHeaders(
        new Response(JSON.stringify({ detail: "Automated crawlers and scanners are not permitted" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        })
      );
    }

    const id = env.LedgerFlowContainer.idFromName("ledgerflow-primary");
    const stub = env.LedgerFlowContainer.get(id);
    return stub.fetch(request);
  },
};
