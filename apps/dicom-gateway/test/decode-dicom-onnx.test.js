const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const express = require("express");
const axios = require("axios");
const multer = require("multer");

const {
  createDecodeDicomRouter,
  normalizeStudyIdentifiers,
} = require("../routes/decode-dicom");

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

test("normalizeStudyIdentifiers distinguishes UID from Orthanc study ID", () => {
  assert.deepEqual(normalizeStudyIdentifiers({ studyId: "1.2.840.10008.99" }), {
    studyInstanceUid: "1.2.840.10008.99",
    orthancStudyId: "",
    resolvedStudyId: "1.2.840.10008.99",
  });
  assert.deepEqual(normalizeStudyIdentifiers({ studyId: "orthanc-study-01" }), {
    studyInstanceUid: "",
    orthancStudyId: "orthanc-study-01",
    resolvedStudyId: "orthanc-study-01",
  });
});

test("POST /api/decode-dicom/onnx-analyze orchestrates decode + ONNX without invoking legacy AI callback", async (t) => {
  let aiCallbacks = 0;
  let aiPayload;
  let visionCalls = 0;
  let orthancCalls = 0;
  let visionShouldFail = false;
  let visionStatusOverride = null;

  const mockOrthanc = express();
  mockOrthanc.get("/instances/:id/file", (req, res) => {
    orthancCalls += 1;
    res.type("application/dicom").send(Buffer.from("SYNTHETIC-DICOM"));
  });
  const orthancServer = http.createServer(mockOrthanc);
  const orthancUrl = await listen(orthancServer);

  const mockVision = express();
  mockVision.post("/analyze", multer().array("files"), (req, res) => {
    visionCalls += 1;
    if (visionShouldFail) {
      return res.status(500).json({ detail: "onnx engine unavailable" });
    }
    if (visionStatusOverride === "domain_mismatch") {
      return res.json({
        status: "domain_mismatch",
        domain: req.body.domain,
        findings: [],
        analyzedFiles: [],
        warning: "Synthetic domain mismatch",
      });
    }
    return res.json({
      status: "ok",
      domain: req.body.domain,
      analyzedFiles: [
        {
          filename: "xray_0.dcm",
          findings: [
            { label: "Normal", confidence: 0.21 },
            { label: "Tuberculosis", confidence: 0.91 },
          ],
        },
      ],
    });
  });
  const visionServer = http.createServer(mockVision);
  const visionUrl = await listen(visionServer);

  const syntheticStudy = {
    orthancStudyId: "orthanc-synth-01",
    studyInstanceUid: "1.2.840.999.1",
    studyMetadata: {
      Modality: "DX",
      BodyPartExamined: "CHEST",
      StudyDescription: "DX CHEST TBC SCREENING",
    },
    instances: [
      {
        orthancInstanceId: "inst-01",
        index: 1,
        imagePngBase64: Buffer.from("png").toString("base64"),
        metadata: {
          Modality: "DX",
          BodyPartExamined: "CHEST",
          SeriesDescription: "CHEST PA",
        },
      },
    ],
  };

  let extractorOverride = () => syntheticStudy;
  const app = express();
  app.use(express.json());
  app.use(
    "/api/decode-dicom",
    createDecodeDicomRouter({
      env: {
        ORTHANC_URL: orthancUrl,
        ORTHANC_USERNAME: "synth",
        ORTHANC_PASSWORD: "pw",
        VISION_SERVICE_URL: visionUrl,
      },
      extractor: (payload) => extractorOverride(payload),
      postToAi: async (url, payload) => {
        aiPayload = payload;
        aiCallbacks += 1;
        return { legacy: true };
      },
    })
  );
  const gatewayServer = http.createServer(app);
  const gatewayUrl = await listen(gatewayServer);

  t.after(async () => {
    await close(gatewayServer);
    await close(visionServer);
    await close(orthancServer);
  });

  const health = await axios.get(`${gatewayUrl}/api/decode-dicom/health`);
  assert.equal(health.data.visionServiceUrl, visionUrl);

  const missingId = await axios.post(
    `${gatewayUrl}/api/decode-dicom/onnx-analyze`,
    {},
    { validateStatus: () => true }
  );
  assert.equal(missingId.status, 400);

  const okRes = await axios.post(`${gatewayUrl}/api/decode-dicom/onnx-analyze`, {
    studyId: "1.2.840.999.1",
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.data.domain, "xray_tuberculosis");
  assert.equal(okRes.data.agentResult.modelUsed, "xray_tuberculosis");
  assert.equal(okRes.data.agentResult.prediction, "Tuberculosis");
  assert.equal(okRes.data.agentResult.confidence, 0.91);
  assert.equal(okRes.data.agentResult.findings[0].severity, "high");
  assert.equal(orthancCalls, 0);
  assert.equal(visionCalls, 1);
  assert.equal(aiCallbacks, 0);

  const rawDicomRes = await axios.post(`${gatewayUrl}/api/decode-dicom/onnx-analyze`, {
    studyId: "1.2.840.999.1",
    domain: "xray",
  });
  assert.equal(rawDicomRes.status, 200);
  assert.equal(rawDicomRes.data.domain, "xray");
  assert.equal(orthancCalls, 1);
  assert.equal(visionCalls, 2);

  const skipCallbackRes = await axios.post(`${gatewayUrl}/api/decode-dicom/study-analysis`, {
    studyInstanceUid: "1.2.840.999.1",
    skipAiCallback: true,
  });
  assert.equal(skipCallbackRes.status, 200);
  assert.equal(skipCallbackRes.data.aiResponse, null);
  assert.equal(skipCallbackRes.data.agentResult.prediction, "Tuberculosis");
  assert.equal(aiCallbacks, 0);

  visionStatusOverride = "domain_mismatch";
  const mismatchRes = await axios.post(`${gatewayUrl}/api/decode-dicom/onnx-analyze`, {
    studyInstanceUid: "1.2.840.999.1",
  });
  assert.equal(mismatchRes.status, 200);
  assert.equal(mismatchRes.data.onnxResult.status, "domain_mismatch");
  assert.equal(mismatchRes.data.agentResult.prediction, "DOMAIN_MISMATCH");

  visionStatusOverride = null;
  visionShouldFail = true;
  const errRes = await axios.post(
    `${gatewayUrl}/api/decode-dicom/onnx-analyze`,
    { studyInstanceUid: "1.2.840.999.1" },
    { validateStatus: () => true }
  );
  assert.equal(errRes.status, 502);
  assert.equal(errRes.data.status, "error");
  assert.match(errRes.data.error, /onnx engine unavailable/);

  visionShouldFail = false;
  extractorOverride = () => ({ ...syntheticStudy, instances: [] });
  const emptyRes = await axios.post(
    `${gatewayUrl}/api/decode-dicom/onnx-analyze`,
    { studyInstanceUid: "1.2.840.999.1" },
    { validateStatus: () => true }
  );
  assert.equal(emptyRes.status, 422);

  extractorOverride = () => syntheticStudy;
  const legacyRes = await axios.post(`${gatewayUrl}/api/decode-dicom/study-analysis`, {
    studyInstanceUid: "1.2.840.999.1",
  });
  assert.equal(legacyRes.status, 200);
  assert.equal(aiCallbacks, 1);
  assert.doesNotMatch(aiPayload.prompt, /Tuberculosis|91\s*%/);
  assert.equal(aiPayload.onnxResult.analyzedFiles[0].findings[1].confidence, 0.91);
  assert.deepEqual(legacyRes.data.aiResponse, { legacy: true });
});
