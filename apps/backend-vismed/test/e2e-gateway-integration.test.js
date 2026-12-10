const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const express = require("express");
const axios = require("axios");
const FormData = require("form-data");

const { getConfig } = require("../config/env");
const { createPacsController } = require("../controllers/pacsController");
const { createWorklistController } = require("../controllers/worklistController");
const { createVideoUploadMiddleware } = require("../middleware/videoUpload");
const { createMwlRouter } = require("../routes/mwl");
const { createPacsRouter } = require("../routes/pacs");
const { createSimulateRouter } = require("../routes/simulate");

const {
  createUploadVideoRouter,
} = require("../../dicom-gateway/routes/convert-dicom/upload-dicom-videos");
const {
  createMwlMakeRouter,
} = require("../../dicom-gateway/routes/mwl-server/mwl-make");
const {
  createMwlReadRouter,
} = require("../../dicom-gateway/routes/mwl-server/mwl-read");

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

function resolveGatewayPython() {
  const winPython = path.resolve(__dirname, "../../dicom-gateway/.venv/Scripts/python.exe");
  const unixPython = path.resolve(__dirname, "../../dicom-gateway/.venv/bin/python");
  if (fs.existsSync(winPython)) return winPython;
  if (fs.existsSync(unixPython)) return unixPython;
  return "python";
}

function makeVideoUploadForm(overrides = {}) {
  const form = new FormData();
  form.append("video", Buffer.from("synthetic-mp4-payload"), {
    filename: "synthetic-endo.mp4",
    contentType: "video/mp4",
  });
  for (const [key, value] of Object.entries({
    patientID: "SYNTH-E2E-01",
    name: "SYNTH^ENDO^PATIENT",
    modality: "ES",
    bodypart: "STOMACH",
    date: "2026-12-10",
    time: "10:15:30",
    accessionNumber: "SYNTH-ACC-E2E-01",
    patientDOB: "1992-03-14",
    patientSex: "F",
    seriesDescription: "Endoscopy E2E Video",
    ...overrides,
  })) {
    form.append(key, value);
  }
  return form;
}

test("E2E Endoskopi: backend -> gateway -> real make_video_dicom.py -> mock Orthanc, plus corrupted video, Orthanc down, and retry", async (t) => {
  const backendTempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vismed-e2e-be-"));
  const gatewayTempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vismed-e2e-gw-"));
  const pythonBin = resolveGatewayPython();

  let orthancMode = "ok";
  const storedDicoms = [];
  const orthancApp = express();
  orthancApp.post(
    "/instances",
    express.raw({ type: "application/dicom", limit: "5mb" }),
    (req, res) => {
      if (orthancMode === "503") {
        return res.status(503).json({ error: "Orthanc temporarily unavailable" });
      }
      const buffer = Buffer.from(req.body);
      storedDicoms.push(buffer);
      return res.json({ Status: "Success", ID: `ORTHANC-SYNTH-${storedDicoms.length}` });
    }
  );
  const orthancServer = http.createServer(orthancApp);
  const liveOrthancUrl = await listen(orthancServer);

  // Reserve a closed port to simulate Orthanc unreachable (ECONNREFUSED)
  const deadServer = http.createServer();
  const deadOrthancUrl = await listen(deadServer);
  await close(deadServer);

  let activeOrthancUrl = liveOrthancUrl;
  let simulateCorruptedVideo = false;

  const gatewayApp = express();
  gatewayApp.use(
    "/api",
    createUploadVideoRouter({
      env: {
        FFMPEG_BIN: "shim-ffmpeg",
        FFPROBE_BIN: "shim-ffprobe",
        PYTHON_BIN: pythonBin,
        get ORTHANC_URL() {
          return activeOrthancUrl;
        },
      },
      tempDir: gatewayTempDir,
      probe: () => {
        if (simulateCorruptedVideo) {
          const err = new Error("Invalid data found when processing input (corrupted stream)");
          err.statusCode = 422;
          throw err;
        }
        return { width: 640, height: 480, fps: 30, duration: 2, totalFrames: 60 };
      },
      execute: (command, args, options) => {
        if (command === "shim-ffmpeg") {
          const inputPath = args[args.indexOf("-i") + 1];
          fs.copyFileSync(inputPath, args[args.length - 1]);
          return { status: 0, stdout: "", stderr: "" };
        }
        return spawnSync(command, args, options);
      },
    })
  );
  const gatewayServer = http.createServer(gatewayApp);
  const gatewayUrl = await listen(gatewayServer);

  const backendConfig = getConfig({
    ENDPOINT: `${gatewayUrl}/api`,
    UPLOAD_TEMP_DIR: backendTempDir,
  });
  const pacsController = createPacsController({ configProvider: () => backendConfig });
  const backendApp = express();
  backendApp.use(
    "/pacs",
    createPacsRouter({
      pacsController,
      uploadMiddleware: createVideoUploadMiddleware({
        tempDir: backendTempDir,
        configProvider: () => backendConfig,
      }),
    })
  );
  const backendServer = http.createServer(backendApp);
  const backendUrl = await listen(backendServer);

  t.after(async () => {
    await close(backendServer);
    await close(gatewayServer);
    await close(orthancServer);
    fs.rmSync(backendTempDir, { recursive: true, force: true });
    fs.rmSync(gatewayTempDir, { recursive: true, force: true });
  });

  // 1. Edge: Corrupted video -> 422, zero Orthanc calls, clean temp dirs
  simulateCorruptedVideo = true;
  const corruptedForm = makeVideoUploadForm();
  const corruptedRes = await axios.post(`${backendUrl}/pacs/upload-videos`, corruptedForm, {
    headers: corruptedForm.getHeaders(),
    validateStatus: () => true,
  });
  assert.equal(corruptedRes.status, 422);
  assert.match(corruptedRes.data.error, /corrupted/i);
  assert.equal(storedDicoms.length, 0);
  assert.equal(fs.readdirSync(backendTempDir).length, 0);
  assert.equal(fs.readdirSync(gatewayTempDir).length, 0);
  simulateCorruptedVideo = false;

  // 2. Edge: Orthanc unreachable (ECONNREFUSED) -> 502, clean temp dirs
  activeOrthancUrl = deadOrthancUrl;
  const unreachableForm = makeVideoUploadForm();
  const unreachableRes = await axios.post(`${backendUrl}/pacs/upload-videos`, unreachableForm, {
    headers: unreachableForm.getHeaders(),
    validateStatus: () => true,
  });
  assert.equal(unreachableRes.status, 502);
  assert.match(unreachableRes.data.error, /Orthanc/i);
  assert.equal(fs.readdirSync(backendTempDir).length, 0);
  assert.equal(fs.readdirSync(gatewayTempDir).length, 0);
  activeOrthancUrl = liveOrthancUrl;

  // 3. Edge: Transient Orthanc 503 followed by successful retry -> real DICOM verified with pydicom
  orthancMode = "503";
  const failedFirstForm = makeVideoUploadForm();
  const failedFirstRes = await axios.post(`${backendUrl}/pacs/upload-videos`, failedFirstForm, {
    headers: failedFirstForm.getHeaders(),
    validateStatus: () => true,
  });
  assert.equal(failedFirstRes.status, 503);
  assert.equal(storedDicoms.length, 0);
  assert.equal(fs.readdirSync(backendTempDir).length, 0);
  assert.equal(fs.readdirSync(gatewayTempDir).length, 0);

  orthancMode = "ok";
  const retryForm = makeVideoUploadForm();
  const successRes = await axios.post(`${backendUrl}/pacs/upload-videos`, retryForm, {
    headers: retryForm.getHeaders(),
    validateStatus: () => true,
  });
  assert.equal(successRes.status, 200);
  assert.equal(successRes.data.status, "OK");
  assert.equal(successRes.data.dicom.orthanc.ID, "ORTHANC-SYNTH-1");
  assert.equal(storedDicoms.length, 1);
  assert.equal(fs.readdirSync(backendTempDir).length, 0);
  assert.equal(fs.readdirSync(gatewayTempDir).length, 0);

  // Verify the real DICOM file stored in Mock Orthanc using pydicom
  const verifyDcmPath = path.join(gatewayTempDir, "verify_stored.dcm");
  fs.writeFileSync(verifyDcmPath, storedDicoms[0]);
  const pyVerify = spawnSync(
    pythonBin,
    [
      "-c",
      [
        "import json, pydicom, sys",
        "ds = pydicom.dcmread(sys.argv[1])",
        "print(json.dumps({",
        "  'PatientID': str(ds.PatientID),",
        "  'PatientName': str(ds.PatientName),",
        "  'Modality': str(ds.Modality),",
        "  'BodyPartExamined': str(ds.BodyPartExamined),",
        "  'StudyDate': str(ds.StudyDate),",
        "  'StudyTime': str(ds.StudyTime),",
        "  'AccessionNumber': str(ds.AccessionNumber),",
        "  'SeriesDescription': str(ds.SeriesDescription),",
        "  'SOPClassUID': str(ds.SOPClassUID),",
        "  'TransferSyntaxUID': str(ds.file_meta.TransferSyntaxUID),",
        "  'NumberOfFrames': str(ds.NumberOfFrames),",
        "}))",
      ].join("\n"),
      verifyDcmPath,
    ],
    { encoding: "utf8" }
  );
  assert.equal(pyVerify.status, 0, pyVerify.stderr);
  const tags = JSON.parse(pyVerify.stdout);
  assert.equal(tags.PatientID, "SYNTH-E2E-01");
  assert.equal(tags.PatientName, "SYNTH^ENDO^PATIENT");
  assert.equal(tags.Modality, "ES");
  assert.equal(tags.BodyPartExamined, "STOMACH");
  assert.equal(tags.StudyDate, "20261210");
  assert.equal(tags.StudyTime, "101530");
  assert.equal(tags.AccessionNumber, "SYNTH-ACC-E2E-01");
  assert.equal(tags.SeriesDescription, "Endoscopy E2E Video");
  assert.equal(tags.SOPClassUID, "1.2.840.10008.5.1.4.1.1.77.1.4.1");
  assert.equal(tags.TransferSyntaxUID, "1.2.840.10008.1.2.4.102");
  assert.equal(tags.NumberOfFrames, "60");
});

test("E2E Worklist & MWL: backend simulate/mwl <-> gateway mwl-make/mwl-read including failure and retry", async (t) => {
  const worklistDir = fs.mkdtempSync(path.join(os.tmpdir(), "vismed-e2e-wl-"));
  const mwlTempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vismed-e2e-wl-tmp-"));
  let failDump2Dcm = true;

  const gatewayApp = express();
  gatewayApp.use(express.json());
  gatewayApp.use(
    "/api",
    createMwlMakeRouter({
      env: { WORKLIST_DIR: worklistDir, MWL_TEMP_DIR: mwlTempDir },
      runCommand: (command, args) => {
        if (failDump2Dcm) {
          return { status: 1, stdout: "", stderr: "dump2dcm simulated failure" };
        }
        const txtPath = args[args.indexOf("-g") + 1];
        const wlPath = args[args.indexOf("-g") + 2];
        fs.copyFileSync(txtPath, wlPath);
        return { status: 0, stdout: "", stderr: "" };
      },
    })
  );
  gatewayApp.use(
    "/api",
    createMwlReadRouter({
      env: { WORKLIST_DIR: worklistDir },
      executeFile: async (command, args) => {
        const wlContent = fs.readFileSync(args[0], "utf8");
        const readTag = (tag) => {
          const match = wlContent.match(new RegExp(`\\(${tag}\\)\\s+[A-Z]+\\s+\\[([^\\]]*)\\]`));
          return match ? match[1] : null;
        };
        return {
          stdout: JSON.stringify({
            "00100020": { Value: [readTag("0010,0020")] },
            "00100010": { Value: [{ Alphabetic: readTag("0010,0010") }] },
            "00080050": { Value: [readTag("0008,0050")] },
            "00100040": { Value: [readTag("0010,0040")] },
            "00100030": { Value: [readTag("0010,0030")] },
            "00400100": {
              Value: [
                {
                  "00080060": { Value: [readTag("0008,0060")] },
                  "00400001": { Value: [readTag("0040,0001")] },
                  "00400002": { Value: [readTag("0040,0002")] },
                  "00400003": { Value: [readTag("0040,0003")] },
                  "00400006": { Value: [readTag("0040,0006")] },
                  "00400007": { Value: [readTag("0040,0007")] },
                  "00400010": { Value: [readTag("0040,0010")] },
                },
              ],
            },
          }),
          stderr: "",
        };
      },
    })
  );
  const gatewayServer = http.createServer(gatewayApp);
  const gatewayUrl = await listen(gatewayServer);

  const backendConfig = getConfig({ ENDPOINT: `${gatewayUrl}/api` });
  const worklistController = createWorklistController({
    configProvider: () => backendConfig,
    simDb: { savePatient: async () => ({ skipped: true }) },
  });
  const backendApp = express();
  backendApp.use(express.json());
  backendApp.use("/mwl", createMwlRouter({ controller: worklistController }));
  backendApp.use("/simulate", createSimulateRouter({ controller: worklistController }));
  const backendServer = http.createServer(backendApp);
  const backendUrl = await listen(backendServer);

  t.after(async () => {
    await close(backendServer);
    await close(gatewayServer);
    fs.rmSync(worklistDir, { recursive: true, force: true });
    fs.rmSync(mwlTempDir, { recursive: true, force: true });
  });

  const payload = {
    patientID: "SYNTH-WL-01",
    patientName: "Synthetic Worklist",
    birthDate: "1990-05-12",
    sex: "M",
    accessionNumber: "SYNTH-WL-ACC-01",
    procedureDesc: "UPPER GI ENDOSCOPY",
    scheduleDate: "2026-12-10",
    scheduleTime: "10:30",
    modality: "ES",
    aet: "ENDO_MODALITY",
    radiologist: "dr. Synthetic, Sp.Rad",
    room: "Ruangan Endoskopi",
  };

  // First attempt fails -> 500, no .wl created, temp dir clean
  const firstAttempt = await axios.post(`${backendUrl}/simulate/kirim-mwl`, payload, {
    validateStatus: () => true,
  });
  assert.equal(firstAttempt.status, 500);
  assert.equal(fs.readdirSync(worklistDir).length, 0);
  assert.equal(fs.readdirSync(mwlTempDir).length, 0);

  // Retry succeeds -> 200, .wl created and readable via GET /mwl/get-mwl
  failDump2Dcm = false;
  const retryAttempt = await axios.post(`${backendUrl}/simulate/kirim-mwl`, payload);
  assert.equal(retryAttempt.status, 200);
  assert.equal(fs.readdirSync(worklistDir).length, 1);
  assert.equal(fs.readdirSync(mwlTempDir).length, 0);

  const listRes = await axios.get(`${backendUrl}/mwl/get-mwl`);
  assert.equal(listRes.status, 200);
  assert.equal(listRes.data.length, 1);
  assert.equal(listRes.data[0].id, "SYNTH-WL-01");
  assert.equal(listRes.data[0].name, "Synthetic Worklist");
  assert.equal(listRes.data[0].modality, "ES");
  assert.equal(listRes.data[0].aet, "ENDO_MODALITY");
  assert.equal(listRes.data[0].radiologist, "dr. Synthetic, Sp.Rad");
  assert.equal(listRes.data[0].room, "Ruangan Endoskopi");
  assert.equal(listRes.data[0].accessionNumber, "SYNTH-WL-ACC-01");
});
