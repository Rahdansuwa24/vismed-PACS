const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const express = require("express");

async function listen(app, t) {
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

test("VisMed chat HTTP contract", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vismed-chat-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const calls = [];
  let respond;
  const upstream = express();
  upstream.use(express.json());
  upstream.post("/v1/chat/completions", (req, res) => {
    calls.push({ body: req.body, auth: req.headers.authorization });
    respond(req, res);
  });
  let studies = [];
  upstream.post("/tools/find", (req, res) => res.json(studies));
  upstream.post("/study-analysis", (req, res) => res.json({}));
  upstream.post("/study-context", (req, res) => res.json({ instances: [] }));
  const onnxResult = {
    status: "ok",
    analyzedFiles: [{ findings: [
      { label: "Kandidat A", confidence: 0.8371 },
      { label: "Kandidat B", confidence: 0.1273 },
    ] }],
  };
  upstream.post("/analyze-image", (req, res) => res.json(onnxResult));
  const endpoint = await listen(upstream, t);
  const env = {
    AI_CHAT_BASE_URL: endpoint + "/v1/",
    AI_CHAT_MODEL: "primary",
    AI_CHAT_FALLBACK_MODEL: "backup",
    AI_CHAT_API_KEY: "synthetic-test-key",
    AI_CHAT_TIMEOUT_MS: "5000",
    UPLOAD_TEMP_DIR: dir,
    DICOM_EXTRACTOR_URL: endpoint,
    DICOM_CONTEXT_ENABLED: "true",
    ORTHANC_URL: endpoint,
    DICOM_ANALYSIS_URL: endpoint + "/study-analysis",
    OHIF_VIEWER_URL: "http://viewer.test/ohif/viewer",
  };
  for (const [key, value] of Object.entries(env)) {
    const original = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    });
  }
  const app = express();
  app.use(express.json());
  app.use("/ai", require("../routes/ai"));
  const base = await listen(app, t) + "/ai";
  const post = (data, route = "/chatbot") => fetch(base + route, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
  const success = (req, res) => res.json({ choices: [{ message: { content: "Jawaban untuk pemeriksaan ini tersedia." } }] });
  const history = [{ role: "user", content: "Pesan lama" }];
  await t.test("readiness and discovery expose configured models", async () => {
    const status = await (await fetch(base + "/status")).json();
    assert.equal(status.modelReady, true);
    assert.deepEqual(status.models, ["primary", "backup"]);
    const listing = await (await fetch(base + "/models")).json();
    assert.deepEqual(listing.models, [{ name: "primary" }, { name: "backup" }]);
    assert.ok(!JSON.stringify([status, listing]).includes(env.AI_CHAT_API_KEY));
  });
  await t.test("chat sends bearer, history and selected model", async () => {
    respond = success;
    const res = await post({ prompt: "Halo", history, model: "backup" });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.response, "Jawaban untuk pemeriksaan ini tersedia.");
    assert.equal(data.model, "backup");
    assert.equal(calls.at(-1).auth, "Bearer " + env.AI_CHAT_API_KEY);
    assert.deepEqual(calls.at(-1).body.messages[1], history[0]);
    assert.equal(calls.at(-1).body.model, "backup");
    const longHistory = Array.from({ length: 8 }, (_, idx) => ({
      role: idx % 2 === 0 ? "user" : "assistant",
      content: `Msg ${idx + 1}`,
    }));
    const trimmedRes = await post({ prompt: "Ringkas", history: longHistory });
    assert.equal(trimmedRes.status, 200);
    assert.deepEqual(
      calls.at(-1).body.messages.slice(1, -1),
      longHistory.slice(-6)
    );
  });
  await t.test("unknown model, unsupported role and missing key stop before HTTP", async () => {
    const count = calls.length;
    assert.equal((await post({ prompt: "Halo", model: "other" })).status, 400);
    assert.equal((await post({ prompt: "Halo", history: [{ role: "system", content: "" }] })).status, 400);
    process.env.AI_CHAT_API_KEY = "";
    assert.equal((await post({ prompt: "Halo" })).status, 503);
    assert.equal((await (await fetch(base + "/status")).json()).modelReady, false);
    process.env.AI_CHAT_API_KEY = env.AI_CHAT_API_KEY;
    assert.equal(calls.length, count);
  });
  await t.test("503 retries the fallback, rejected credentials and timeout return safe JSON", async () => {
    respond = (req, res) => req.body.model === "primary" ? res.sendStatus(503) : success(req, res);
    assert.equal((await (await post({ prompt: "Halo" })).json()).model, "backup");
    assert.deepEqual(calls.slice(-2).map(call => call.body.model), ["primary", "backup"]);
    const count = calls.length;
    respond = (req, res) => res.status(401).send(env.AI_CHAT_API_KEY);
    const res = await post({ prompt: "Halo" });
    assert.equal(res.status, 502);
    assert.deepEqual(Object.keys(await res.clone().json()), ["error"]);
    assert.ok(!(await res.text()).includes(env.AI_CHAT_API_KEY));
    assert.equal(calls.length, count + 1);
    respond = () => {};
    process.env.AI_CHAT_TIMEOUT_MS = "50";
    assert.equal((await post({ prompt: "Halo" })).status, 504);
    process.env.AI_CHAT_TIMEOUT_MS = env.AI_CHAT_TIMEOUT_MS;
  });
  await t.test("missing studies and ambiguous studies return without calling the LLM", async () => {
    const count = calls.length;
    const search = () => post({ prompt: "nama pasien Contoh" });
    const empty = await search();
    assert.equal(empty.status, 200);
    assert.match((await empty.json()).response, /tidak ditemukan/);
    const dates = Array.from({ length: 16 }, (_, index) => `202612${String(index + 1).padStart(2, "0")}`);
    dates[1] = undefined;
    dates[15] = "2026-12-16";
    studies = dates.map((studyDate, index) => ({
      ID: `study-${index}`,
      MainDicomTags: {
        StudyInstanceUID: "1.2.3.4.5.6." + index,
        StudyDate: studyDate,
        Modality: index % 2 ? "CT" : "",
        StudyDescription: index % 2 ? `Deskripsi uji ${index}` : "",
      },
      PatientMainDicomTags: { PatientName: "CONTOH^UJI", PatientID: "test-id" },
      Series: index % 2 ? ["series-test"] : [],
    }));
    const ambiguous = await search();
    assert.equal(ambiguous.status, 200);
    const data = await ambiguous.json();
    assert.equal(data.disambiguationRequired, true);
    assert.equal(
      data.response,
      "Ditemukan 16 pemeriksaan untuk Contoh Uji (ID: test-id). Silakan pilih salah satu pemeriksaan pada kartu di bawah untuk dianalisis."
    );
    assert.doesNotMatch(data.response, /\n|Pemeriksaan \d+:|\[STUDY_CANDIDATE:/i);
    const descending = [...studies.slice(2).reverse(), studies[0], studies[1]];
    assert.deepEqual(data.candidates, descending.map(study => ({
      orthancStudyId: study.ID,
      patientName: "Contoh Uji",
      patientId: "test-id",
      ...(study.MainDicomTags.StudyDate && { studyDate: study.MainDicomTags.StudyDate }),
      modality: study.MainDicomTags.Modality,
      studyDescription: study.MainDicomTags.StudyDescription,
      seriesCount: study.Series.length,
    })));
    assert.deepEqual(data.viewerLinks, []);

    const neutralResponse = "Ditemukan 16 pemeriksaan yang cocok. Silakan pilih salah satu pemeriksaan pada kartu di bawah.";
    for (const patient of [
      { PatientName: "CONTOH^UJI", PatientID: "other-id" },
      { PatientName: "CONTOH^LAIN", PatientID: "test-id" },
      { PatientName: "CONTOH^UJI" },
    ]) {
      studies[0].PatientMainDicomTags = patient;
      const mixed = await search();
      assert.equal(mixed.status, 200);
      assert.equal((await mixed.json()).response, neutralResponse);
    }
    assert.equal(calls.length, count);
  });
  await t.test("a single matching study supplies its OHIF link in the response", async () => {
    studies = [{
      ID: "first",
      MainDicomTags: { StudyInstanceUID: "1.2.3.4.5.6.0" },
      PatientMainDicomTags: { PatientName: "CONTOH^UJI" },
    }];
    respond = success;
    const res = await post({ prompt: "tampilkan viewer untuk nama pasien Contoh" });
    assert.equal(res.status, 200);
    const data = await res.json();
    const viewerUrl = env.OHIF_VIEWER_URL + "?StudyInstanceUIDs=1.2.3.4.5.6.0";
    assert.deepEqual(data.viewerLinks, [{ studyInstanceUid: "1.2.3.4.5.6.0", viewerUrl }]);
    assert.ok(data.response.includes(viewerUrl));
  });
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  await t.test("multipart forwards image and history and removes temporary files on all paths", async () => {
    const upload = (type, filename, body = png) => {
      const form = new FormData();
      form.append("prompt", "Halo");
      form.append("history", JSON.stringify(history));
      form.append("model", "backup");
      form.append("files", new Blob([body], { type }), filename);
      return fetch(base + "/chatbot", { method: "POST", body: form });
    };
    respond = success;
    assert.equal((await upload("image/png", "scan.png")).status, 200);
    const { messages, model } = calls.at(-1).body;
    assert.match(messages.at(-1).content[0].text, /Kandidat A, Kandidat B/);
    assert.doesNotMatch(messages.at(-1).content[0].text, /0\.8371|83\.71%|indikasi kuat/i);
    assert.equal(model, "backup");
    assert.deepEqual(messages[1], history[0]);
    assert.equal(messages.at(-1).content[1].image_url.url, "data:image/png;base64," + png.toString("base64"));
    assert.deepEqual(await fs.readdir(dir), []);
    respond = (req, res) => res.sendStatus(500);
    assert.equal((await upload("image/png", "scan.png")).status, 502);
    assert.deepEqual(await fs.readdir(dir), []);
    assert.equal((await upload("image/png", "scan.png", "invalid")).status, 415);
    assert.equal((await upload("application/pdf", "scan.pdf")).status, 400);
    assert.deepEqual(await fs.readdir(dir), []);
  });
  await t.test("DICOM classification context omits scores and preserves unrelated percentages", async () => {
    respond = (req, res) => res.json({ choices: [{ message: {
      content: "Angka 25% (25%) berasal dari konteks pemeriksaan yang diberikan.",
    } }] });
    for (const route of ["/chatbot", "/dicom-analysis"]) {
      const res = await post({ prompt: "Jelaskan catatan pemeriksaan (25%).", onnxResult }, route);
      assert.equal(res.status, 200);
      assert.match((await res.json()).response, /\(25%\)/);
      const input = calls.at(-1).body.messages.at(-1).content;
      assert.match(input, /Kandidat A, Kandidat B/);
      assert.doesNotMatch(input, /0\.8371|83\.71%|indikasi kuat/i);
    }
    const empty = await post({ onnxResult: { status: "ok", analyzedFiles: [] } }, "/dicom-analysis");
    assert.equal(empty.status, 200);
    assert.match(calls.at(-1).body.messages.at(-1).content, /tidak mengembalikan label kandidat/);
  });
  await t.test("DICOM gateway callback uses vision and retains response contract", async () => {
    respond = success;
    const image = { data: png.toString("base64"), mimeType: "image/png" };
    const res = await post({ prompt: "Halo", images: [image] }, "/dicom-analysis");
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.skipDicomContext, true);
    assert.equal(data.source, "vismed-dicom-analysis-callback");
    assert.equal(data.imagesProcessed, 1);
    assert.match(data.response, /Jawaban untuk pemeriksaan ini tersedia\./);
    assert.equal(data.languageFallbackUsed, false);
    assert.equal(calls.at(-1).body.messages.at(-1).content[1].image_url.url, "data:image/png;base64," + image.data);
    respond = (req, res) => res.json({ choices: [{ message: { content: "?" } }] });
    const fallback = await (await post({ images: [image] }, "/dicom-analysis")).json();
    assert.equal(fallback.languageFallbackUsed, true);
    assert.match(fallback.response, /ringkasan pemeriksaan/i);
  });
});
