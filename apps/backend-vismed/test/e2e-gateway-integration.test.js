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

test("E2E Worklist & MWL: legacy routes and the synthetic managed order lifecycle", async (t) => {
  const { createWorklistLifecycle } = require("../services/worklist/worklistLifecycle");
  const { createWorklistStore } = require("../services/worklist/worklistStore");
  const { createMwlInGateway, deleteMwlInGateway, runMwlHousekeeping } = require("../services/integrations/gatewayClient");
  const { createStudyStableRouter } = require("../routes/studyStable");
  const { createStudyStableEvents } = require("../services/worklist/studyStableEvents");
  const worklistDir = fs.mkdtempSync(path.join(os.tmpdir(), "vismed-e2e-wl-"));
  const mwlTempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vismed-e2e-wl-tmp-"));
  const storeDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "vismed-e2e-mwl-store-"));
  let failDump2Dcm = true;
  let gatewayAvailable = true;

  function readMockDataset(command, args) {
    const wlContent = fs.readFileSync(args[0], "utf8");
    const readTag = (tag) => [...wlContent.matchAll(new RegExp(`\\(${tag}\\)\\s+[A-Z]+\\s+\\[([^\\]]*)\\]`, "g"))].at(-1)?.[1];
    const dataset = Object.fromEntries(
      ["0010,0020", "0008,0050", "0010,0040", "0010,0030", "0020,000D"].map((tag) =>
        [tag.replace(",", ""), { Value: [readTag(tag)] }])
    );
    dataset["00100010"] = { Value: [{ Alphabetic: readTag("0010,0010") }] };
    const sps = Object.fromEntries(
      ["0008,0060", "0040,0001", "0040,0002", "0040,0003", "0040,0006", "0040,0007", "0040,0010"].map((tag) =>
        [tag.replace(",", ""), { Value: [readTag(tag)] }])
    );
    dataset["00400100"] = { Value: [sps] };
    return { status: 0, stdout: JSON.stringify(dataset) };
  }

  const gatewayApp = express();
  gatewayApp.use(express.json());
  gatewayApp.use(
    "/api",
    createMwlMakeRouter({
      env: { WORKLIST_DIR: worklistDir, MWL_TEMP_DIR: mwlTempDir },
      readCommand: readMockDataset,
      now: () => Date.parse("2026-12-16T12:00:00+07:00"),
      runCommand: (command, args) => {
        if (failDump2Dcm) {
          return { status: 1, stdout: "", stderr: "dump2dcm simulated failure" };
        }
        const txtPath = args[args.indexOf("-g") + 1];
        const wlPath = args[args.indexOf("-g") + 2];
        assert.equal(path.dirname(wlPath), worklistDir);
        assert.match(path.basename(wlPath), /^[0-9a-f-]{36}\.tmp$/);
        fs.copyFileSync(txtPath, wlPath);
        return { status: 0, stdout: "", stderr: "" };
      },
    })
  );
  gatewayApp.use(
    "/api",
    createMwlReadRouter({
      env: { WORKLIST_DIR: worklistDir },
      executeFile: readMockDataset,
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
  const lifecycle = createWorklistLifecycle({
    store: createWorklistStore(storeDirectory),
    publish: (payload) => createMwlInGateway(payload, backendConfig),
    remove: (accession) => {
      if (!gatewayAvailable) throw new Error("Synthetic outage");
      return deleteMwlInGateway(accession, backendConfig);
    },
    housekeeping: () => runMwlHousekeeping(backendConfig),
  });
  backendApp.use("/mwl", createMwlRouter({
    controller: worklistController,
    manager: { lifecycle, echo: async () => { throw new Error("Synthetic echo failure"); } },
  }));
  const queued = new Map();
  const pool = {
    async query(sql, params) {
      if (sql.startsWith("INSERT")) {
        const [study_id, study_uid, accession_number] = params;
        const key = `${study_id}/${study_uid}`;
        if (!queued.has(key)) queued.set(key, { study_id, study_uid, accession_number, attempts: 0 });
        return {};
      }
      if (sql.startsWith("WITH")) {
        const event = [...queued.values()].find((entry) => !entry.outcome && !entry.lease && !entry.deferred);
        if (!event) return { rows: [] };
        event.lease = params[0];
        event.attempts += 1;
        return { rows: [event] };
      }
      const event = [...queued.values()].find((entry) => entry.lease === params[0]);
      assert.ok(event);
      delete event.lease;
      if (sql.includes("SET outcome")) event.outcome = params[1];
      else event.deferred = true;
      return {};
    },
  };
  let events = createStudyStableEvents(pool, lifecycle.completeStable);
  backendApp.use("/pacs/internal", createStudyStableRouter({ events, token: "synthetic-hook-test" }));
  backendApp.use("/simulate", createSimulateRouter({ controller: worklistController }));
  const backendServer = http.createServer(backendApp);
  const backendUrl = await listen(backendServer);

  t.after(async () => {
    await close(backendServer);
    await close(gatewayServer);
    fs.rmSync(worklistDir, { recursive: true, force: true });
    fs.rmSync(mwlTempDir, { recursive: true, force: true });
    fs.rmSync(storeDirectory, { recursive: true, force: true });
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

  const api = `${backendUrl}/mwl/manager`;
  await axios.put(`${api}/mappings/SYNTH-DX`, {
    modality: "DX", stationAet: "DX_FIRST", room: "DR", procedureDesc: "Synthetic DX",
  });
  const { data: pending } = await axios.post(`${api}/orders`, { procedureCode: "SYNTH-DX" });
  assert.equal(pending.status, "PENDING");
  assert.ok(pending.orderId);
  assert.equal(pending.accessionNumber, undefined);
  assert.equal(pending.modality, "DX");
  const action = (name, body = {}) => axios.post(`${api}/orders/${pending.orderId}/${name}`, body);
  await assert.rejects(action("schedule"), { status: 400 });
  await action("demographics", { patientID: "SYNTH-DX-ID", patientName: "Synthetic DX", birthDate: "2000-01-02" });
  const { data: scheduled } = await action("schedule", {
    accessionNumber: "SYNTH-DX-01", scheduleDate: "2027-01-01", scheduleTime: "11:30",
  });
  assert.equal(scheduled.status, "SCHEDULED");
  const file = path.join(worklistDir, "SYNTH-DX-01.wl");
  const legacyFile = path.join(worklistDir, "mwl-SYNTH-DX-01.wl");
  const original = fs.readFileSync(file);
  fs.renameSync(file, legacyFile);
  failDump2Dcm = true;
  await assert.rejects(action("reschedule", { aet: "DX_SECOND" }), { status: 500 });
  assert.deepEqual(fs.readFileSync(legacyFile), original);
  assert.equal(fs.existsSync(file), false);
  failDump2Dcm = false;
  const { data: rescheduled } = await action("reschedule");
  assert.equal(rescheduled.studyInstanceUid, scheduled.studyInstanceUid);
  assert.match(scheduled.studyInstanceUid, /^2\.25\.\d+$/);
  assert.equal(fs.existsSync(legacyFile), false);
  const { data: rows } = await axios.get(`${backendUrl}/mwl/get-mwl`);
  const dx = rows.find((row) => row.accessionNumber === "SYNTH-DX-01");
  assert.equal(dx.modality, "DX");
  assert.equal(dx.aet, "DX_SECOND");
  assert.equal(dx.studyInstanceUid, scheduled.studyInstanceUid);

  const compose = fs.readFileSync(path.resolve(__dirname, "../../../docker-compose.yml"), "utf8");
  assert.match(compose, /MWL_STORE_DIR: \/app\/tmp\/mwl\r?\n[\s\S]*backend-mwl-store:\/app\/tmp\/mwl/);
  const reopened = await createWorklistStore(storeDirectory).read();
  assert.equal(reopened.orders[0].orderId, pending.orderId);
  assert.equal(reopened.orders[0].audit[0].changes.find(({ field }) => field === "birthDate").after, "2000-01-02");
  assert.equal(reopened.mappings[0].stationAet, "DX_FIRST");

  const { data: cleanup } = await axios.post(`${api}/housekeeping`);
  assert.deepEqual(cleanup, { removed: 1, failed: 0 });
  assert.equal(fs.existsSync(file), true);
  assert.equal((await action("regenerate")).data.studyInstanceUid, scheduled.studyInstanceUid);
  assert.equal((await action("cancel")).data.status, "CANCELLED");
  assert.equal((await action("cancel")).data.status, "CANCELLED");
  assert.deepEqual(fs.readdirSync(worklistDir), []);
  await assert.rejects(axios.post(`${backendUrl}/simulate/kirim-mwl`, { ...payload, modality: "UNKNOWN" }),
    { status: 400 });
  const { data: completionOrder } = await axios.post(`${api}/orders`, {
    ...payload, accessionNumber: "SYNTH-COMPLETE-1",
  });
  const completionUrl = `${api}/orders/${completionOrder.orderId}`;
  await axios.post(`${completionUrl}/schedule`);
  assert.equal((await axios.post(`${completionUrl}/complete`)).data.status, "COMPLETED");
  assert.deepEqual(fs.readdirSync(worklistDir), []);
  await assert.rejects(axios.post(`${api}/echo`, { target: "SYNTH_MODALITY" }), { status: 502 });
  assert.equal((await axios.get(api)).data.observations[0].status, "FAILED");
  const { data: find } = await axios.post(`${api}/find-observations`, {
    target: "DX_SECOND", at: "2026-01-01T00:00:00+07:00", status: "SUCCESS",
  });
  assert.equal(find.at, "2025-12-31T17:00:00.000Z");
  assert.equal(find.source, "Log Orthanc (input operator)");

  const { data: hookOrder } = await axios.post(`${api}/orders`, { ...payload, accessionNumber: "SYNTH-HOOK-01" });
  const hookOrderUrl = `${api}/orders/${hookOrder.orderId}`;
  const { data: hookScheduled } = await axios.post(`${hookOrderUrl}/schedule`);
  const hookFile = path.join(worklistDir, "SYNTH-HOOK-01.wl");
  const webhook = `${backendUrl}/pacs/internal/study-stable`;
  const headers = { "X-Vismed-Study-Token": "synthetic-hook-test" };
  const stable = {
    studyId: "aaaaaaaa-bbbbbbbb-cccccccc-dddddddd-eeeeeeee",
    studyInstanceUid: hookScheduled.studyInstanceUid,
    accessionNumber: hookScheduled.accessionNumber,
  };
  await assert.rejects(axios.post(webhook, stable), { status: 401 });
  await assert.rejects(axios.post(webhook, { ...stable, studyInstanceUid: "bad" }, { headers }), { status: 400 });
  assert.equal((await axios.post(webhook, { ...stable, studyInstanceUid: "2.25.1" }, { headers })).status, 202);
  await events.processNext();
  assert.equal([...queued.values()][0].outcome, "IGNORED");
  assert.equal(fs.existsSync(hookFile), true);
  await axios.post(webhook, stable, { headers });
  await axios.post(webhook, stable, { headers });
  assert.equal(queued.size, 2);
  gatewayAvailable = false;
  await events.processNext();
  const [persistedJob] = [...queued.values()].filter(({ deferred }) => deferred);
  assert.equal(persistedJob.attempts, 1);
  const pendingHook = (await createWorklistStore(storeDirectory).read()).orders.find(({ orderId }) => orderId === hookOrder.orderId);
  assert.equal(pendingHook.status, "SCHEDULED");
  assert.equal(pendingHook.pending.action, "complete");
  assert.equal(fs.existsSync(hookFile), true);
  gatewayAvailable = true;
  persistedJob.deferred = false;
  const restarted = createWorklistLifecycle({
    store: createWorklistStore(storeDirectory),
    remove: (accession) => deleteMwlInGateway(accession, backendConfig),
  });
  events = createStudyStableEvents(pool, restarted.completeStable);
  await events.processNext();
  assert.equal(persistedJob.outcome, "COMPLETED");
  assert.equal(fs.existsSync(hookFile), false);
  assert.equal((await restarted.read()).orders.find(({ orderId }) => orderId === hookOrder.orderId).status, "COMPLETED");
  assert.equal(await events.processNext(), false);
});
