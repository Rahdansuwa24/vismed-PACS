const assert = require("node:assert/strict");
const test = require("node:test");
const http = require("node:http");
const { randomBytes } = require("node:crypto");
const express = require("express");
const cookies = require("cookie-parser");
const { createAuth, hash } = require("../services/auth");
const { createDicomwebRouter } = require("../routes/dicomweb");
const { createPatientPortalRouter, listPatientStudies } = require("../routes/patientPortal");

async function listen(t, handler) {
  const server = http.createServer(handler);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test("DICOMweb enforces method RBAC and binds patient metadata, frames and bulkdata to the session and study", async (t) => {
  const studyA = "2.25.1";
  const studyB = "2.25.2";
  const orthancId = "aaaaaaaa-bbbbbbbb-cccccccc-dddddddd-eeeeeeee";
  const instance = `/studies/${studyA}/series/2.25.3/instances/2.25.4`;
  const bulk = `${instance}/bulk/7fe00010`;
  const hits = [];
  const orthanc = await listen(t, (req, res) => {
    hits.push([req.method, req.url]);
    if (req.method === "POST") {
      let received = "";
      req.on("data", (chunk) => { received += chunk; });
      req.on("end", () => {
        assert.equal(received, "--SYNTHETIC--\r\n");
        res.writeHead(200).end();
      });
      return;
    }
    if (req.url.endsWith("/metadata")) {
      res.writeHead(200, { "Content-Type": "application/dicom+json" }).end(JSON.stringify([{
        "0020000D": { vr: "UI", Value: [studyA] },
        "7FE00010": { vr: "OB", BulkDataURI: `http://orthanc.invalid/dicom-web${bulk}` },
        "00081190": { vr: "UR", Value: [`/dicom-web/studies/${studyB}`] },
      }]));
      return;
    }
    if (req.url.startsWith("/dicom-web/studies?")) {
      res.writeHead(200, { "Content-Type": "application/dicom+json" }).end(JSON.stringify(
        [studyA, studyB].map((uid) => ({ "0020000D": { Value: [uid] } }))));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/octet-stream" }).end("SYNTHETIC");
  });
  const sessions = new Map();
  const actors = {};
  const expires_at = new Date(Date.now() + 3600000);
  for (const role of ["PATIENT", "DOCTOR", "RADIOGRAPHER", "ADMIN"]) {
    const token = randomBytes(32).toString("base64url");
    const user = { session_id: hash(token), role, patient_id: role === "PATIENT" ? "SYNTH-A" : null, expires_at };
    sessions.set(user.session_id, user);
    actors[role] = { token, user };
  }
  let now = Date.now();
  let uniqueStudy = true;
  const auth = createAuth({ query: async (_sql, [id]) => ({ rows: [sessions.get(id)].filter(Boolean) }) }, {
    secret: randomBytes(32).toString("hex"), origin: "http://localhost", secure: false, clock: () => now,
  });
  const app = express();
  app.use(cookies());
  const configProvider = () => ({ orthancUrl: orthanc });
  const verifyStudy = async (uid, id, patient) => uniqueStudy && uid === studyA && id === orthancId && patient === "SYNTH-A";
  app.use("/dicom-web", createDicomwebRouter({ auth, configProvider }));
  app.use("/pacs/patient-dicomweb", createDicomwebRouter({ auth, configProvider, scoped: true, verifyStudy }));
  app.use("/pacs", createPatientPortalRouter({
    auth, viewerEnabled: true, verifyStudy,
    findStudies: async () => [{ studyInstanceUID: studyA, orthancId, description: "Synthetic" }],
    loadSr: async () => ({ status: "available", reports: [] }),
  }));
  const host = await listen(t, app);
  const staff = "/dicom-web";
  const scoped = "/pacs/patient-dicomweb";
  const study = `/studies/${studyA}`;
  const request = (path, role, options = {}, viewer = "") => fetch(host + path, {
    ...options, headers: {
      Origin: "http://localhost",
      ...(role && { Cookie: `vismed_session=${actors[role].token}${viewer ? `; ${viewer}` : ""}` }),
      ...options.headers,
    },
  });
  assert.equal((await request(staff + study)).status, 401);
  assert.equal((await request(staff + study, "ADMIN")).status, 403);
  assert.equal((await request(staff + study, "PATIENT")).status, 403);
  assert.equal((await request(scoped + study, "PATIENT")).status, 401);
  assert.equal((await request("/pacs/patient-view?patientID=SYNTH-B", "PATIENT")).status, 403);
  assert.equal((await request(`/pacs/patient-view/studies/${studyB}/sr`, "PATIENT")).status, 403);
  const issue = await request(`/pacs/patient-view/studies/${studyA}/viewer`, "PATIENT", { method: "POST" });
  assert.equal(issue.status, 200);
  const viewer = issue.headers.get("set-cookie").split(";")[0];
  const other = randomBytes(32).toString("base64url");
  sessions.set(hash(other), { role: "PATIENT", patient_id: "SYNTH-B", expires_at, session_id: hash(other) });
  assert.equal((await request(scoped + study, null, {
    headers: { Cookie: `vismed_session=${other}; ${viewer}` },
  })).status, 401);
  assert.doesNotMatch(JSON.stringify(await issue.json()), /vismed_viewer/);
  for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
    assert.equal((await request(staff + study, "DOCTOR", { method })).status, 403);
    assert.equal((await request(scoped + study, "PATIENT", { method }, viewer)).status, 403);
  }
  assert.equal((await request(scoped + `/studies/${studyB}`, "PATIENT", {}, viewer)).status, 403);
  assert.equal((await request(scoped + `/studies?StudyInstanceUID=${studyA}&0020000D=${studyB}`, "PATIENT", {}, viewer)).status, 403);
  assert.deepEqual(hits, []);
  assert.equal((await request(staff + study, "DOCTOR")).status, 200);
  assert.equal((await request(staff + study, "RADIOGRAPHER", { method: "PUT" })).status, 200);
  assert.equal((await request(staff + study, "RADIOGRAPHER", { method: "DELETE" })).status, 200);
  assert.equal((await request(staff + "/studies", "RADIOGRAPHER", {
    method: "POST", headers: { "Content-Type": 'multipart/related; boundary=SYNTHETIC' }, body: "--SYNTHETIC--\r\n",
  })).status, 200);
  assert.equal((await request(scoped + study, "PATIENT", { method: "HEAD" }, viewer)).status, 200);
  const rows = await (await request(scoped + "/studies", "PATIENT", {}, viewer)).json();
  assert.deepEqual(rows.map((row) => row["0020000D"].Value[0]), [studyA]);
  const [metadata] = await (await request(scoped + instance + "/metadata", "PATIENT", {}, viewer)).json();
  assert.equal(metadata["7FE00010"].BulkDataURI, scoped + bulk);
  assert.equal(metadata["00081190"], undefined);
  assert.equal((await request(metadata["7FE00010"].BulkDataURI, "PATIENT", {}, viewer)).status, 200);
  assert.equal((await request(scoped + instance + "/frames/1,2", "PATIENT", {}, viewer)).status, 200);
  uniqueStudy = false;
  assert.equal((await request(scoped + study, "PATIENT", {}, viewer)).status, 403);
  uniqueStudy = true;
  now += 6 * 60 * 1000;
  assert.equal((await request(scoped + study, "PATIENT", {}, viewer)).status, 401);
  const refreshed = (await request(`/pacs/patient-view/studies/${studyA}/viewer`, "PATIENT", {
    method: "POST",
  })).headers.get("set-cookie").split(";")[0];
  assert.equal((await request(scoped + study, "PATIENT", {}, refreshed)).status, 200);
  sessions.delete(actors.PATIENT.user.session_id);
  assert.equal((await request(scoped + study, "PATIENT", {}, refreshed)).status, 401);
});

test("patient discovery excludes studies with mixed or different issuers", async () => {
  const study = { ID: "aaaaaaaa-bbbbbbbb-cccccccc-dddddddd-eeeeeeee",
    PatientMainDicomTags: { PatientID: "SYNTH" }, MainDicomTags: { StudyInstanceUID: "2.25.100" } };
  const http = {
    post: async () => ({ data: [study] }),
    get: async (url) => ({ data: url.includes("instances-tags")
      ? { a: { PatientID: "SYNTH" }, b: { PatientID: "SYNTH", IssuerOfPatientID: "OTHER" } }
      : { PatientID: "SYNTH" } }),
  };
  assert.deepEqual(await listPatientStudies({ patient_id: "SYNTH", patient_issuer: "" }, {}, http), []);
  assert.deepEqual(await listPatientStudies({ patient_id: "SYNTH", patient_issuer: "VISMED" }, {}, http), []);
});
