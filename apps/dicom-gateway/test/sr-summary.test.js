const assert = require("node:assert/strict");
const test = require("node:test");
const { randomBytes } = require("node:crypto");
const express = require("express");
const { createSrSummaryRouter } = require("../routes/decode-dicom/sr-summary");

test("private SR route authenticates backend calls and passes only study identifiers to the parser", async (t) => {
  const token = randomBytes(24).toString("hex");
  const app = express();
  let parsed = null;
  app.use(express.json());
  app.use("/internal", createSrSummaryRouter({
    env: { VISMED_SR_SERVICE_TOKEN: token },
    parse: async (study) => {
      parsed = study;
      return { status: "available", reports: [] };
    },
  }));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/internal/sr-summary`;
  const study = { orthancId: "aaaaaaaa-bbbbbbbb-cccccccc-dddddddd-eeeeeeee", studyInstanceUID: "2.25.100" };
  const send = (body, auth) => fetch(url, {
    method: "POST", body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", ...(auth && { "X-Vismed-SR-Token": auth }) },
  });
  assert.equal((await send(study)).status, 401);
  assert.equal((await send({ ...study, studyInstanceUID: "invalid" }, token)).status, 400);
  assert.equal(parsed, null);
  const response = await send({ ...study, orthancUrl: "http://unused.invalid", aiUrl: "http://unused.invalid" }, token);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "available");
  assert.deepEqual(parsed, study);
});
