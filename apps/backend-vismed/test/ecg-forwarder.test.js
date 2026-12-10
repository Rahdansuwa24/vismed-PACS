const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const express = require("express");
const axios = require("axios");

const { createEcgForwarderController } = require("../controllers/ecgForwarderController");
const { createEcgForwarderRouter } = require("../routes/ecg-forwarder");
const { createEcgLogStore } = require("../services/ecgLogStore");

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve(`http://127.0.0.1:${server.address().port}`);
    });
  });
}

function close(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

test("ECG forwarder tracks heartbeat window, persists logs, and surfaces write errors", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vismed-ecg-test-"));
  const logFilePath = path.join(tempDir, "ecg-logs.json");
  let fakeNow = 100000;

  const store = createEcgLogStore({
    logFilePath,
    heartbeatTimeoutMs: 25000,
    now: () => fakeNow,
  });

  const app = express();
  app.use(express.json());
  app.use("/pacs", createEcgForwarderRouter({ controller: createEcgForwarderController({ store }) }));
  const server = http.createServer(app);
  const baseUrl = await listen(server);

  t.after(async () => {
    await close(server);
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const initialStatus = await axios.get(`${baseUrl}/pacs/ecg-status`);
  assert.equal(initialStatus.data.status, "offline");

  await axios.post(`${baseUrl}/pacs/ecg-heartbeat`, {
    watchDir: "/synthetic/incoming",
    orthancUrl: "http://127.0.0.1:8042",
  });
  const activeStatus = await axios.get(`${baseUrl}/pacs/ecg-status`);
  assert.equal(activeStatus.data.status, "active");
  assert.equal(activeStatus.data.config.watchDir, "/synthetic/incoming");

  fakeNow += 30000;
  const expiredStatus = await axios.get(`${baseUrl}/pacs/ecg-status`);
  assert.equal(expiredStatus.data.status, "offline");

  const logRes = await axios.post(`${baseUrl}/pacs/ecg-log`, {
    level: "INFO",
    filename: "synthetic-ecg.xml",
    nomor_pelayanan: "SYNTH-001",
    status: "success",
    message: "Processed",
  });
  assert.equal(logRes.status, 200);
  assert.equal(logRes.data.log.filename, "synthetic-ecg.xml");

  const logsRes = await axios.get(`${baseUrl}/pacs/ecg-logs`);
  assert.equal(logsRes.data.length, 1);
  assert.equal(logsRes.data[0].nomor_pelayanan, "SYNTH-001");

  const brokenStore = createEcgLogStore({
    logFilePath,
    fsPromises: {
      readFile: async () => "[]",
      mkdir: async () => {},
      writeFile: async () => {
        throw new Error("disk full");
      },
    },
  });
  const brokenApp = express();
  brokenApp.use(express.json());
  brokenApp.use(
    "/pacs",
    createEcgForwarderRouter({ controller: createEcgForwarderController({ store: brokenStore }) })
  );
  const brokenServer = http.createServer(brokenApp);
  const brokenUrl = await listen(brokenServer);
  t.after(() => close(brokenServer));

  const failedLog = await axios.post(
    `${brokenUrl}/pacs/ecg-log`,
    { message: "fail" },
    { validateStatus: () => true }
  );
  assert.equal(failedLog.status, 500);
  assert.match(failedLog.data.error, /disk full/);
});
