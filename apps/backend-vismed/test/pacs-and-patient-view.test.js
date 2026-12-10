const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const express = require("express");
const axios = require("axios");

const { getConfig } = require("../config/env");
const { createPacsController } = require("../controllers/pacsController");
const { createPatientViewController } = require("../controllers/patientViewController");
const { createPacsRouter } = require("../routes/pacs");
const { createPatientViewRouter } = require("../routes/patient-view");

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

test("GET /pacs/studies queries configured PACS_URL with auth and surfaces missing config", async (t) => {
  let seenAuth = "";
  const mockOrthanc = express();
  mockOrthanc.get("/studies", (req, res) => {
    seenAuth = req.headers.authorization || "";
    res.json(["study-1", "study-2"]);
  });
  const orthancServer = http.createServer(mockOrthanc);
  const pacsUrl = await listen(orthancServer);

  let currentConfig = getConfig({
    PACS_URL: pacsUrl,
    ORTHANC_USERNAME: "synthetic-user",
    ORTHANC_PASSWORD: "synthetic-password",
  });

  const app = express();
  app.use(
    "/pacs",
    createPacsRouter({
      pacsController: createPacsController({ configProvider: () => currentConfig }),
    })
  );
  const backendServer = http.createServer(app);
  const backendUrl = await listen(backendServer);

  t.after(async () => {
    await close(backendServer);
    await close(orthancServer);
  });

  const okResponse = await axios.get(`${backendUrl}/pacs/studies`);
  assert.equal(okResponse.status, 200);
  assert.deepEqual(okResponse.data, ["study-1", "study-2"]);
  assert.ok(seenAuth.startsWith("Basic "));

  currentConfig = getConfig({});
  const missingResponse = await axios.get(`${backendUrl}/pacs/studies`, {
    validateStatus: () => true,
  });
  assert.equal(missingResponse.status, 500);
  assert.match(missingResponse.data.error, /PACS_URL/);
});

test("GET /pacs/patient-view selects latest study and falls back cleanly when decode fails", async (t) => {
  let decodeShouldFail = false;
  let analyzedStudyId = "";

  const mockServer = express();
  mockServer.use(express.json());
  mockServer.post("/tools/find", (req, res) => {
    if (req.body.Query?.PatientID === "SYNTH-MISSING") {
      return res.json([]);
    }
    return res.json([
      { ID: "older-study", MainDicomTags: { StudyDate: "20261201", StudyTime: "080000" } },
      { ID: "latest-study", MainDicomTags: { StudyDate: "20261209", StudyTime: "093000" } },
    ]);
  });
  mockServer.post("/api/decode-dicom/study-analysis", (req, res) => {
    analyzedStudyId = req.body.orthancStudyId;
    if (decodeShouldFail) {
      return res.status(502).json({ error: "decode down" });
    }
    return res.json({ summary: "synthetic ok" });
  });

  const upstream = http.createServer(mockServer);
  const upstreamUrl = await listen(upstream);

  const config = getConfig({
    ORTHANC_URL: upstreamUrl,
    DICOM_ANALYSIS_URL: `${upstreamUrl}/api/decode-dicom/study-analysis`,
  });
  const app = express();
  app.use(
    "/pacs",
    createPatientViewRouter({
      controller: createPatientViewController({ configProvider: () => config }),
    })
  );
  const backendServer = http.createServer(app);
  const backendUrl = await listen(backendServer);

  t.after(async () => {
    await close(backendServer);
    await close(upstream);
  });

  const badReq = await axios.get(`${backendUrl}/pacs/patient-view`, {
    validateStatus: () => true,
  });
  assert.equal(badReq.status, 400);

  const notFound = await axios.get(`${backendUrl}/pacs/patient-view?patientID=SYNTH-MISSING`, {
    validateStatus: () => true,
  });
  assert.equal(notFound.status, 404);

  const success = await axios.get(`${backendUrl}/pacs/patient-view?patientID=SYNTH-01`);
  assert.equal(success.status, 200);
  assert.equal(analyzedStudyId, "latest-study");
  assert.equal(success.data.study.ID, "latest-study");
  assert.equal(success.data.analysis.summary, "synthetic ok");

  decodeShouldFail = true;
  const fallback = await axios.get(`${backendUrl}/pacs/patient-view?patientID=SYNTH-01`);
  assert.equal(fallback.status, 200);
  assert.equal(fallback.data.study.ID, "latest-study");
  assert.deepEqual(fallback.data.analysis.decodedStudy.instances, []);
  assert.match(fallback.data.analysis.error, /Decode server error/);
});
