const BACKEND_PREFIXES = ["/api/", "/health", "/r/", "/unsubscribe"];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isBackendRoute =
      url.pathname === "/health" ||
      url.pathname === "/unsubscribe" ||
      BACKEND_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));

    if (isBackendRoute) {
      const origin = (env.BACKEND_ORIGIN || "https://ai-career-copilot-taupe-five.vercel.app").replace(/\/+$/, "");
      const targetUrl = new URL(url.pathname + url.search, origin);
      const headers = new Headers(request.headers);
      headers.set("host", new URL(origin).host);
      headers.set("x-forwarded-host", url.host);
      headers.set("x-forwarded-proto", url.protocol.replace(":", ""));

      const proxied = new Request(targetUrl.toString(), {
        method: request.method,
        headers,
        body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
        redirect: "manual",
      });
      return fetch(proxied);
    }

    return env.ASSETS.fetch(request);
  },
};
