const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const { once } = require("node:events");
const { hash } = require("../services/auth");

async function listen(t, handler) {
  const server = http.createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

test("OHIF agent proxy enforces clinical sessions and streams SSE", { timeout: 8000 }, async t => {
  const tokens = { DOCTOR: "d".repeat(43), RADIOGRAPHER: "r".repeat(43), PATIENT: "p".repeat(43) };
  const roles = new Map(Object.entries(tokens).map(([role, token]) => [hash(token), role]));
  const hits = [];
  let finishStream;
  const upstream = await listen(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    hits.push({ url: req.url, method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString() });
    if (req.url === "/api/unavailable") {
      return res.writeHead(502).end("private upstream error");
    }
    if (req.method === "GET") {
      return res.writeHead(200, { "Content-Type": "application/json" }).end('{"agents":[]}');
    }
    res.writeHead(200, { "Content-Type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" });
    res.write("data: first\n\n");
    finishStream = () => res.end("data: second\n\n");
  });

  t.mock.method(require("dotenv"), "config", () => ({}));
  t.mock.method(require("../services/worklist/worklistRuntime"), "createWorklistRuntime", () => ({
    pool: { query: async (_sql, [token]) => ({ rows: roles.has(token) ? [{ role: roles.get(token) }] : [] }) },
  }));
  const env = { NODE_ENV: "test", VISMED_AGENT_URL: upstream.url, VISMED_VIEWER_SECRET: "s".repeat(32),
    VISMED_PUBLIC_ORIGIN: "https://ohif.test" };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const { url } = await listen(t, require("../app"));
  const agent = url + "/agent";
  const cookie = role => ({ Cookie: "vismed_session=" + tokens[role] });
  assert.equal((await fetch(agent + "/api/agents")).status, 401);
  assert.equal((await fetch(agent + "/api/agents", { headers: cookie("PATIENT") })).status, 403);
  assert.equal((await fetch(agent + "/api/stream", {
    method: "POST", headers: { ...cookie("DOCTOR"), Origin: "https://other.test" },
  })).status, 403);
  assert.deepEqual(hits, []);

  const listing = await fetch(agent + "/api/agents", { headers: cookie("RADIOGRAPHER") });
  assert.deepEqual(await listing.json(), { agents: [] });
  assert.equal(hits[0].url, "/api/agents");

  const body = '{"messages":[{"role":"user","content":"Test"}]}';
  for (const role of ["DOCTOR", "RADIOGRAPHER"]) {
    const response = await fetch(agent + "/api/stream?format=sse", {
      method: "POST",
      headers: { ...cookie(role), Origin: "https://ohif.test", Accept: "text/event-stream",
        "Content-Type": "application/json", Authorization: "Bearer synthetic-token" },
      body,
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-vercel-ai-ui-message-stream"), "v1");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    assert.equal(decoder.decode((await reader.read()).value), "data: first\n\n");
    finishStream();
    assert.equal(decoder.decode((await reader.read()).value), "data: second\n\n");
    assert.equal((await reader.read()).done, true);
    const hit = hits.at(-1);
    assert.equal(hit.url, "/api/stream?format=sse");
    assert.equal(hit.body, body);
    assert.equal(hit.headers.cookie, undefined);
    assert.equal(hit.headers.authorization, undefined);
  }

  const error = await fetch(agent + "/api/unavailable", { headers: cookie("DOCTOR") });
  assert.equal(error.status, 502);
  assert.deepEqual(await error.json(), { error: "Layanan AI Copilot gagal merespons." });
  await new Promise(resolve => upstream.server.close(resolve));
  const offline = await fetch(agent + "/api/agents", { headers: cookie("DOCTOR") });
  assert.equal(offline.status, 503);
  assert.deepEqual(await offline.json(), { error: "Layanan AI Copilot belum tersedia." });
});
