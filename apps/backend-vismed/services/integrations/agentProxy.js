const http = require("node:http");
const https = require("node:https");
const { pipeline } = require("node:stream");

const requestHeaders = ["accept", "content-type"];
const responseHeaders = [
  "content-type",
  "content-encoding",
  "content-length",
  "x-vercel-ai-ui-message-stream",
  "x-vercel-ai-data-stream",
];

function createAgentProxy(baseUrl = process.env.VISMED_AGENT_URL || "http://vismed-agent:4111") {
  return (req, res) => {
    if (req.method !== "GET" && req.method !== "POST") {
      return res.set("Allow", "GET, POST").status(405).json({ error: "Metode tidak didukung." });
    }

    const unavailable = () => res.status(503).json({ error: "Layanan AI Copilot belum tersedia." });
    const badGateway = () => res.status(502).json({ error: "Layanan AI Copilot gagal merespons." });
    let target;
    try {
      target = new URL(baseUrl);
      if (!["http:", "https:"].includes(target.protocol) ||
          target.username || target.password || target.search || target.hash) {
        return unavailable();
      }
    } catch {
      return unavailable();
    }

    const headers = { "accept-encoding": "identity" };
    for (const name of requestHeaders) {
      if (req.headers[name]) headers[name] = req.headers[name];
    }
    const body = req.method === "POST" && Buffer.isBuffer(req.body) ? req.body : null;
    if (body) headers["content-length"] = body.length;
    const transport = target.protocol === "https:" ? https : http;
    const upstream = transport.request(target, {
      method: req.method,
      path: target.pathname.replace(/\/$/, "") + req.url,
      headers,
    }, (response) => {
      const status = response.statusCode;
      if (status >= 500 || (status >= 300 && status < 400)) {
        response.destroy();
        return status === 503 ? unavailable() : badGateway();
      }

      res.status(status);
      res.set({
        "Cache-Control": "no-store",
        "X-Accel-Buffering": "no",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
      });
      for (const name of responseHeaders) {
        if (response.headers[name]) res.set(name, response.headers[name]);
      }
      res.flushHeaders();
      pipeline(response, res, () => {});
    });

    upstream.setTimeout(600_000, () => upstream.destroy());
    upstream.on("error", (error) => {
      if (res.destroyed || res.writableEnded) return;
      if (res.headersSent) return res.destroy();
      if (["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(error.code)) return unavailable();
      return badGateway();
    });
    res.once("close", () => {
      if (!res.writableFinished) upstream.destroy();
    });
    upstream.end(body ?? undefined);
  };
}

module.exports = { createAgentProxy };
