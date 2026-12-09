const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const test = require("node:test");
const express = require("express");
const axios = require("axios");
const FormData = require("form-data");
const {
  createUploadVideoRouter,
  probeVideo,
} = require("../routes/convert-dicom/upload-dicom-videos");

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

function makeUploadForm({
  filename = "synthetic.mp4",
  contentType = "video/mp4",
  metadata = {},
  file = Buffer.from("synthetic video"),
} = {}) {
  const form = new FormData();
  form.append("video", file, { filename, contentType });
  for (const [key, value] of Object.entries({
    patientID: "SYNTH-PATIENT-01",
    name: "SYNTH^PATIENT",
    modality: "ES",
    bodypart: "STOMACH",
    date: "2026-12-09",
    time: "11:12:13",
    accessionNumber: "SYNTH-ACC-01",
    patientDOB: "2000-01-02",
    patientSex: "F",
    seriesDescription: "Synthetic endoscopy video",
    ...metadata,
  })) {
    form.append(key, value);
  }
  return form;
}

test("probeVideo rejects invalid frame rate before conversion", () => {
  const output = JSON.stringify({
    streams: [{
      codec_type: "video",
      width: 320,
      height: 240,
      avg_frame_rate: "0/0",
      r_frame_rate: "0/0",
      duration: "2",
      nb_frames: "50",
    }],
  });
  const execute = () => ({ status: 0, stdout: output });

  assert.throws(
    () => probeVideo("synthetic.mp4", execute, "mock-ffprobe"),
    (error) => error.statusCode === 422,
  );
});

test("video upload converts synthetic input and posts DICOM to local Orthanc mock", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vismed-video-e2e-"));
  let mockOrthancServer;
  const orthancApp = express();
  let receivedDicom;

  orthancApp.post(
    "/instances",
    express.raw({ type: "application/dicom", limit: "1mb" }),
    (req, res) => {
      receivedDicom = Buffer.from(req.body);
      res.json({ Status: "Success", ID: "SYNTH-ORTHANC-ID" });
    },
  );
  mockOrthancServer = http.createServer(orthancApp);
  const orthancUrl = await listen(mockOrthancServer);
  const callOrder = [];
  let dicomParams;
  const execute = (command, args) => {
    callOrder.push(command);
    if (command === "mock-ffmpeg") {
      const inputPath = args[args.indexOf("-i") + 1];
      fs.copyFileSync(inputPath, args[args.length - 1]);
      return { status: 0, stdout: "", stderr: "" };
    }

    if (command === "mock-python") {
      const paramsPath = args[args.indexOf("--params") + 1];
      dicomParams = JSON.parse(fs.readFileSync(paramsPath, "utf8"));
      fs.writeFileSync(dicomParams.dcmPath, Buffer.alloc(600, 1));
      return { status: 0, stdout: "OK|0.01|320x240|50", stderr: "" };
    }

    throw new Error(`Unexpected mock tool: ${command}`);
  };
  const app = express();
  app.use(
    "/api",
    createUploadVideoRouter({
      env: {
        FFMPEG_BIN: "mock-ffmpeg",
        PYTHON_BIN: "mock-python",
        ORTHANC_URL: orthancUrl,
      },
      execute,
      probe: () => {
        callOrder.push("probe");
        return { width: 320, height: 240, fps: 25, duration: 2, totalFrames: 50 };
      },
      tempDir,
    }),
  );

  const server = http.createServer(app);
  const apiUrl = await listen(server);
  t.after(async () => {
    await close(server);
    await close(mockOrthancServer);
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const form = makeUploadForm();
  const response = await axios.post(`${apiUrl}/api/upload-video`, form, {
    headers: form.getHeaders(),
  });

  assert.equal(response.data.status, "OK");
  assert.equal(response.data.dicom.orthanc.ID, "SYNTH-ORTHANC-ID");
  assert.ok(receivedDicom.length >= 500);
  assert.equal(dicomParams.patientID, "SYNTH-PATIENT-01");
  assert.equal(dicomParams.accessionNumber, "SYNTH-ACC-01");
  assert.deepEqual(callOrder, ["probe", "mock-ffmpeg", "probe", "mock-python"]);
  assert.equal(fs.readdirSync(tempDir).length, 0);
});

test("video upload rejects invalid files, excessive size, and missing metadata", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vismed-video-validation-"));
  const app = express();
  app.use(
    "/api",
    createUploadVideoRouter({
      env: { FFMPEG_BIN: "must-not-run", PYTHON_BIN: "must-not-run" },
      execute: () => {
        throw new Error("Conversion must not run for invalid input");
      },
      probe: () => {
        throw new Error("Probe must not run for invalid input");
      },
      tempDir,
      maxVideoBytes: 4,
    }),
  );
  const server = http.createServer(app);
  const apiUrl = await listen(server);
  t.after(async () => {
    await close(server);
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const unsupported = makeUploadForm({ filename: "not-video.txt", contentType: "text/plain" });
  const unsupportedResponse = await axios.post(`${apiUrl}/api/upload-video`, unsupported, {
    headers: unsupported.getHeaders(),
    validateStatus: () => true,
  });
  assert.equal(unsupportedResponse.status, 415);

  const oversized = makeUploadForm({
    file: Buffer.from("more than four bytes"),
  });
  const oversizedResponse = await axios.post(`${apiUrl}/api/upload-video`, oversized, {
    headers: oversized.getHeaders(),
    validateStatus: () => true,
  });
  assert.equal(oversizedResponse.status, 413);

  const incomplete = makeUploadForm({ file: Buffer.from("ok"), metadata: { patientID: "" } });
  const incompleteResponse = await axios.post(`${apiUrl}/api/upload-video`, incomplete, {
    headers: incomplete.getHeaders(),
    validateStatus: () => true,
  });
  assert.equal(incompleteResponse.status, 400);
  assert.match(incompleteResponse.data.error, /patientID/);
  assert.equal(fs.readdirSync(tempDir).length, 0);
});
