const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const test = require("node:test");
const express = require("express");
const multer = require("multer");
const axios = require("axios");
const FormData = require("form-data");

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

function makeForm(metadata = {}) {
  const form = new FormData();
  form.append("video", Buffer.from("synthetic video"), {
    filename: "synthetic.mp4",
    contentType: "video/mp4",
  });
  for (const [key, value] of Object.entries({
    patientID: "SYNTH-PATIENT-01",
    name: "SYNTH^PATIENT",
    modality: "ES",
    bodypart: "STOMACH",
    date: "20261209",
    time: "111213",
    accessionNumber: "SYNTH-ACC-01",
    patientDOB: "20000102",
    patientSex: "F",
    seriesDescription: "Synthetic endoscopy video",
    ...metadata,
  })) {
    form.append(key, value);
  }
  return form;
}

test("PACS upload proxy validates metadata, forwards optional fields, and preserves gateway status", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vismed-pacs-proxy-"));
  const previousEndpoint = process.env.ENDPOINT;
  const previousTempDir = process.env.UPLOAD_TEMP_DIR;
  let received;

  const gatewayApp = express();
  gatewayApp.post(
    "/upload-video",
    multer({ storage: multer.memoryStorage() }).single("video"),
    (req, res) => {
      received = { body: req.body, fileSize: req.file.size };
      res.status(422).json({ error: "synthetic invalid video" });
    },
  );
  const gatewayServer = http.createServer(gatewayApp);
  process.env.ENDPOINT = await listen(gatewayServer);
  process.env.UPLOAD_TEMP_DIR = tempDir;

  const routePath = require.resolve("../routes/pacs-post");
  delete require.cache[routePath];
  const pacsRouter = require("../routes/pacs-post");
  const app = express();
  app.use("/pacs", pacsRouter);
  const backendServer = http.createServer(app);
  const backendUrl = await listen(backendServer);

  t.after(async () => {
    await close(backendServer);
    await close(gatewayServer);
    delete require.cache[routePath];
    if (previousEndpoint === undefined) delete process.env.ENDPOINT;
    else process.env.ENDPOINT = previousEndpoint;
    if (previousTempDir === undefined) delete process.env.UPLOAD_TEMP_DIR;
    else process.env.UPLOAD_TEMP_DIR = previousTempDir;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const form = makeForm();
  const response = await axios.post(`${backendUrl}/pacs/upload-videos`, form, {
    headers: form.getHeaders(),
    validateStatus: () => true,
  });

  assert.equal(response.status, 422);
  assert.deepEqual(response.data, { error: "synthetic invalid video" });
  assert.equal(received.body.accessionNumber, "SYNTH-ACC-01");
  assert.equal(received.body.patientDOB, "20000102");
  assert.equal(received.body.patientSex, "F");
  assert.equal(received.body.seriesDescription, "Synthetic endoscopy video");
  assert.ok(received.fileSize > 0);
  assert.equal(fs.readdirSync(tempDir).length, 0);
});

test("PACS upload proxy rejects missing required metadata and removes its temporary file", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vismed-pacs-invalid-"));
  const previousEndpoint = process.env.ENDPOINT;
  const previousTempDir = process.env.UPLOAD_TEMP_DIR;
  let gatewayRequests = 0;

  const gatewayApp = express();
  gatewayApp.post("/upload-video", (req, res) => {
    gatewayRequests += 1;
    res.json({ status: "unexpected" });
  });
  const gatewayServer = http.createServer(gatewayApp);
  process.env.ENDPOINT = await listen(gatewayServer);
  process.env.UPLOAD_TEMP_DIR = tempDir;

  const routePath = require.resolve("../routes/pacs-post");
  delete require.cache[routePath];
  const app = express();
  app.use("/pacs", require("../routes/pacs-post"));
  const backendServer = http.createServer(app);
  const backendUrl = await listen(backendServer);

  t.after(async () => {
    await close(backendServer);
    await close(gatewayServer);
    delete require.cache[routePath];
    if (previousEndpoint === undefined) delete process.env.ENDPOINT;
    else process.env.ENDPOINT = previousEndpoint;
    if (previousTempDir === undefined) delete process.env.UPLOAD_TEMP_DIR;
    else process.env.UPLOAD_TEMP_DIR = previousTempDir;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const form = makeForm({ patientID: "" });
  const response = await axios.post(`${backendUrl}/pacs/upload-videos`, form, {
    headers: form.getHeaders(),
    validateStatus: () => true,
  });

  assert.equal(response.status, 400);
  assert.match(response.data.error, /patientID/);
  assert.equal(gatewayRequests, 0);
  assert.equal(fs.readdirSync(tempDir).length, 0);
});
