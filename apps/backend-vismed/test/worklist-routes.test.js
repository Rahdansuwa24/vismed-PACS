const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const express = require("express");
const axios = require("axios");

const { getConfig } = require("../config/env");
const { createWorklistController } = require("../controllers/worklistController");
const { createMwlRouter } = require("../routes/mwl");
const { createPacsRouter } = require("../routes/pacs");
const { createSimulateRouter } = require("../routes/simulate");
const { createSimDbClient } = require("../services/worklist/simDb");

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

test("simDb stays safely disabled when optional mysql2 driver is absent", async () => {
  const warnings = [];
  const simDb = createSimDbClient({
    driverLoader: () => {
      throw new Error("Cannot find module 'mysql2'");
    },
    logger: { warn: (...args) => warnings.push(args.join(" ")), error: () => {} },
  });

  assert.equal(simDb.isEnabled, false);
  assert.equal(warnings.length, 1);
  assert.deepEqual(await simDb.savePatient({ patientID: "SYNTH-01" }), { skipped: true });
});

test("MWL routes and simulate endpoint normalize payload, keep alias, and handle errors", async (t) => {
  let receivedMwl = null;
  let failGateway = false;
  const savedRows = [];

  const mockGateway = express();
  mockGateway.use(express.json());
  mockGateway.get("/mwl-get", (req, res) => {
    res.json([{ id: "SYNTH-01", name: "SYNTH PATIENT", modality: "ES" }]);
  });
  mockGateway.post("/mwl-post", (req, res) => {
    if (failGateway) {
      return res.status(502).json({ error: "dump2dcm failed" });
    }
    receivedMwl = req.body;
    return res.json({ status: "OK", file: "/tmp/mwl-SYNTH-ACC.wl" });
  });

  const gatewayServer = http.createServer(mockGateway);
  const gatewayUrl = await listen(gatewayServer);

  let currentConfig = getConfig({ ENDPOINT: gatewayUrl });
  const controller = createWorklistController({
    configProvider: () => currentConfig,
    simDb: {
      savePatient: async (record) => {
        savedRows.push(record);
        return { saved: true };
      },
    },
  });

  const app = express();
  app.use(express.json());
  app.use("/mwl", createMwlRouter({ controller }));
  app.use("/pacs", createPacsRouter({ worklistController: controller }));
  app.use("/simulate", createSimulateRouter({ controller }));
  const backendServer = http.createServer(app);
  const backendUrl = await listen(backendServer);

  t.after(async () => {
    await close(backendServer);
    await close(gatewayServer);
  });

  const canonical = await axios.get(`${backendUrl}/mwl/get-mwl`);
  const alias = await axios.get(`${backendUrl}/pacs/get-mwl`);
  assert.equal(canonical.status, 200);
  assert.deepEqual(canonical.data, alias.data);

  const missing = await axios.post(
    `${backendUrl}/simulate/kirim-mwl`,
    { patientID: "SYNTH-01" },
    { validateStatus: () => true }
  );
  assert.equal(missing.status, 400);
  assert.match(missing.data.error, /patientName/);

  const created = await axios.post(`${backendUrl}/simulate/kirim-mwl`, {
    patientID: "SYNTH-01",
    patientName: "Synthetic Patient",
    birthDate: "1995-04-05",
    sex: "F",
    accessionNumber: "SYNTH-ACC-01",
    procedureDesc: "GASTROSCOPY",
    scheduleDate: "2026-12-10",
    scheduleTime: "09:15",
    modality: "ES",
    aet: "ENDO1",
    radiologist: "dr. Synthetic",
  });
  assert.equal(created.status, 200);
  assert.equal(receivedMwl.patientName, "Synthetic^Patient");
  assert.equal(receivedMwl.birthDate, "19950405");
  assert.equal(receivedMwl.scheduleDate, "20261210");
  assert.equal(receivedMwl.scheduleTime, "091500");
  assert.equal(receivedMwl.modality, "ES");
  assert.equal(savedRows.length, 1);

  failGateway = true;
  const gatewayErr = await axios.post(
    `${backendUrl}/simulate/kirim-mwl`,
    {
      patientID: "SYNTH-01",
      patientName: "Synthetic Patient",
      birthDate: "1995-04-05",
      accessionNumber: "SYNTH-ACC-01",
      scheduleDate: "2026-12-10",
      scheduleTime: "09:15",
    },
    { validateStatus: () => true }
  );
  assert.equal(gatewayErr.status, 502);
  assert.deepEqual(gatewayErr.data, { error: "dump2dcm failed" });

  currentConfig = getConfig({});
  const noEndpoint = await axios.get(`${backendUrl}/mwl/get-mwl`, {
    validateStatus: () => true,
  });
  assert.equal(noEndpoint.status, 500);
  assert.match(noEndpoint.data.error, /ENDPOINT/);
});
