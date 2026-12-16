const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const test = require("node:test");
const express = require("express");
const axios = require("axios");
const { createMwlMakeRouter } = require("../routes/mwl-server/mwl-make");
const { createMwlReadRouter } = require("../routes/mwl-server/mwl-read");
const {
  DEFAULT_WORKLIST_DIR,
  resolveWorklistDir,
} = require("../routes/mwl-server/worklist-dir");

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

function makeDicomJson() {
  return {
    "00080050": { Value: ["SYNTH-ACC-01"] },
    "00100010": { Value: [{ Alphabetic: "SYNTH^PATIENT" }] },
    "00100020": { Value: ["SYNTH-PATIENT-01"] },
    "00100030": { Value: ["20000102"] },
    "00100040": { Value: ["F"] },
    "00400100": {
      Value: [
        {
          "00080060": { Value: ["CT"] },
          "00400001": { Value: ["SYNTH_AET"] },
          "00400002": { Value: ["20261209"] },
          "00400003": { Value: ["111213"] },
          "00400006": { Value: [{ Alphabetic: "DR^SYNTH" }] },
          "00400007": { Value: ["CT CHEST"] },
          "00400009": { Value: ["SPS-SYNTH-01"] },
          "00400010": { Value: ["SYNTH ROOM"] },
        },
      ],
    },
  };
}

test("MWL create/read roundtrip keeps radiologist and room and cleans temp files", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vismed-mwl-test-"));
  const worklistDir = path.join(root, "worklists");
  const tempDir = path.join(root, "temporary");
  const env = {
    WORKLIST_DIR: worklistDir,
    MWL_TEMP_DIR: tempDir,
    DUMP2DCM_PATH: "mock-dump2dcm",
    DCM2JSON_PATH: "mock-dcm2json",
  };
  const app = express();
  app.use(express.json());
  app.use(
    createMwlMakeRouter({
      env,
      runCommand: (command, args) => {
        assert.equal(command, "mock-dump2dcm");
        assert.equal(args[0], "-g");
        assert.equal(path.dirname(args[2]), worklistDir);
        assert.equal(path.extname(args[2]), ".tmp");
        const content = fs.readFileSync(args[1], "utf8");
        assert.match(content, /\(0040,0006\) PN \[DR\^SYNTH\]/);
        assert.match(content, /\(0040,0010\) LO \[SYNTH ROOM\]/);
        assert.match(content, /\(0020,000D\) UI \[2\.25\.\d+\]/);
        assert.deepEqual(fs.readdirSync(worklistDir), []);
        fs.writeFileSync(args[2], JSON.stringify(makeDicomJson()));
        return { status: 0, stdout: "", stderr: "" };
      },
    }),
  );
  app.use(
    createMwlReadRouter({
      env,
      executeFile: async (command, args) => {
        assert.equal(command, "mock-dcm2json");
        return { stdout: await fs.promises.readFile(args[0], "utf8") };
      },
    }),
  );

  const server = http.createServer(app);
  const baseUrl = await listen(server);
  t.after(async () => {
    await close(server);
    fs.rmSync(root, { recursive: true, force: true });
  });

  const created = await axios.post(`${baseUrl}/mwl-post`, {
    patientID: "SYNTH-PATIENT-01",
    patientName: "SYNTH PATIENT",
    birthDate: "20000102",
    sex: "F",
    accessionNumber: "SYNTH-ACC-01",
    procedureDesc: "CT CHEST",
    scheduleDate: "2026-12-09",
    scheduleTime: "11:12:13",
    modality: "CT",
    aet: "SYNTH_AET",
    radiologist: "DR SYNTH",
    room: "SYNTH ROOM",
  });

  assert.equal(created.data.status, "OK");
  assert.equal(path.basename(created.data.file), "SYNTH-ACC-01.wl");
  assert.equal(fs.readdirSync(tempDir).length, 0);

  const listed = await axios.get(`${baseUrl}/mwl-get`);
  assert.equal(listed.data.length, 1);
  assert.equal(listed.data[0].id, "SYNTH-PATIENT-01");
  assert.equal(listed.data[0].radiologist, "DR SYNTH");
  assert.equal(listed.data[0].room, "SYNTH ROOM");
  assert.equal(listed.data[0].spsId, "SPS-SYNTH-01");
});

test("MWL conversion failure returns JSON and removes temporary files", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vismed-mwl-failure-"));
  const worklistDir = path.join(root, "worklists");
  const tempDir = path.join(root, "temporary");
  const app = express();
  app.use(express.json());
  app.use(
    createMwlMakeRouter({
      env: {
        WORKLIST_DIR: worklistDir,
        MWL_TEMP_DIR: tempDir,
        DUMP2DCM_PATH: "mock-dump2dcm",
      },
      runCommand: () => ({ status: 1, stdout: "", stderr: "synthetic converter failure" }),
    }),
  );

  const server = http.createServer(app);
  const baseUrl = await listen(server);
  t.after(async () => {
    await close(server);
    fs.rmSync(root, { recursive: true, force: true });
  });

  await assert.rejects(
    axios.post(`${baseUrl}/mwl-post`, {
      patientID: "SYNTH-PATIENT-02",
      patientName: "SYNTH PATIENT",
      birthDate: "20000102",
      accessionNumber: "SYNTH-ACC-02",
      scheduleDate: "2026-12-09",
      scheduleTime: "11:12:13",
    }),
    (error) => {
      assert.equal(error.response.status, 500);
      assert.equal(error.response.data.error, "Gagal mengonversi metadata MWL ke DICOM");
      return true;
    },
  );

  assert.equal(fs.readdirSync(tempDir).length, 0);
  assert.equal(fs.readdirSync(worklistDir).length, 0);
});

test("resolveWorklistDir avoids standalone /var/lib/orthanc/worklists fallback and creates missing dir", async (t) => {
  assert.equal(resolveWorklistDir({}), DEFAULT_WORKLIST_DIR);
  assert.notEqual(DEFAULT_WORKLIST_DIR, "/var/lib/orthanc/worklists");

  const customDir = path.join(os.tmpdir(), "vismed-mwl-custom-dir");
  assert.equal(resolveWorklistDir({ WORKLIST_DIR: customDir }), path.resolve(customDir));

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vismed-mwl-empty-"));
  const freshDir = path.join(root, "nested-worklists");
  const app = express();
  app.use(createMwlReadRouter({ env: { WORKLIST_DIR: freshDir } }));
  const server = http.createServer(app);
  const baseUrl = await listen(server);
  t.after(async () => {
    await close(server);
    fs.rmSync(root, { recursive: true, force: true });
  });

  const response = await axios.get(`${baseUrl}/mwl-get`);
  assert.equal(response.status, 200);
  assert.deepEqual(response.data, []);
  assert.equal(fs.existsSync(freshDir), true);
});
