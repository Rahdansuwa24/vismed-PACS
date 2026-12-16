const express = require("express");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const FormData = require("form-data");
const axios = require("axios");
const multer = require("multer");

const PY_SCRIPT_PATH = path.join(__dirname, "extract_study_context.py");
const DEFAULT_PYTHON = "/home/pacs/servers/runtime/venvs/dicom-gateway-convert/bin/python";
const RAW_DICOM_DOMAINS = new Set(["ecg", "ct_brain", "ct_chest", "xray"]);

function safeInt(value, fallback, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

function getRuntimeConfig(env = process.env) {
  return {
    pythonBin: env.DECODE_DICOM_PYTHON || env.PYTHON_BIN || DEFAULT_PYTHON,
    orthancUrl: String(env.ORTHANC_URL || "http://127.0.0.1:8042").trim().replace(/\/+$/, ""),
    orthancUsername: env.ORTHANC_USERNAME || env.ORTHANC_USER || "",
    orthancPassword: env.ORTHANC_PASSWORD || env.ORTHANC_PASS || "",
    visionServiceUrl: String(env.VISION_SERVICE_URL || "http://127.0.0.1:5000").trim().replace(/\/+$/, ""),
    aiChatbotUrl: String(env.AI_CHATBOT_URL || "http://127.0.0.1:3000/ai/chatbot").trim(),
  };
}

function normalizeStudyIdentifiers(reqBody = {}) {
  let studyInstanceUid = reqBody.studyInstanceUid ? String(reqBody.studyInstanceUid).trim() : "";
  let orthancStudyId = reqBody.orthancStudyId ? String(reqBody.orthancStudyId).trim() : "";
  const genericStudyId = reqBody.studyId ? String(reqBody.studyId).trim() : "";

  if (!studyInstanceUid && !orthancStudyId && genericStudyId) {
    if (genericStudyId.includes(".")) {
      studyInstanceUid = genericStudyId;
    } else {
      orthancStudyId = genericStudyId;
    }
  }

  return {
    studyInstanceUid,
    orthancStudyId,
    resolvedStudyId: studyInstanceUid || orthancStudyId || genericStudyId || "",
  };
}

function runExtractor(payload, { env = process.env, execute = spawnSync } = {}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "decode-dicom-"));
  const paramsPath = path.join(tempDir, "params.json");
  const { pythonBin } = getRuntimeConfig(env);

  try {
    fs.writeFileSync(paramsPath, JSON.stringify(payload));

    const result = execute(
      pythonBin,
      [PY_SCRIPT_PATH, "--params", paramsPath],
      {
        encoding: "utf8",
        maxBuffer: 25 * 1024 * 1024,
      }
    );

    if (result.error) {
      throw result.error;
    }
    if (result.status !== 0) {
      throw new Error((result.stderr || result.stdout || "Python extractor failed").slice(0, 1000));
    }

    return JSON.parse(result.stdout);
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_) {
      // Ignore temp cleanup failure
    }
  }
}

function selectedDebugFields(decodedStudy) {
  return {
    selectedOrthancStudyId: decodedStudy.selectedOrthancStudyId || decodedStudy.orthancStudyId,
    selectedStudyInstanceUid: decodedStudy.selectedStudyInstanceUid || decodedStudy.studyInstanceUid,
    selectedOrthancSeriesId: decodedStudy.selectedOrthancSeriesId,
    selectedInstanceIds: decodedStudy.selectedInstanceIds || [],
    selectedSeriesDescriptions: decodedStudy.selectedSeriesDescriptions || [],
    selectedBodyParts: decodedStudy.selectedBodyParts || [],
    selectedIndexes: decodedStudy.selectedIndexes || [],
    selectedSeriesCandidates: decodedStudy.selectedSeriesCandidates || [],
    warning: decodedStudy.warning,
    warnings: decodedStudy.warnings || [],
  };
}

function collectImages(decodedStudy) {
  const images = [];
  const studyMetadata = decodedStudy.studyMetadata || {};
  const isStudyEcg = String(studyMetadata.Modality || "").toUpperCase().trim() === "ECG";

  for (const instance of decodedStudy.instances || []) {
    if (isStudyEcg || instance.metadata?.Modality === "ECG" || instance.mediaType === "waveform") {
      images.push({
        mimeType: "application/dicom",
        data: null,
        mediaType: "waveform",
        orthancInstanceId: instance.orthancInstanceId,
        source: {
          orthancInstanceId: instance.orthancInstanceId,
          index: instance.index,
          selectedIndex: instance.selectedIndex,
          seriesDescription: instance.metadata?.SeriesDescription,
          bodyPartExamined: instance.metadata?.BodyPartExamined,
        },
      });
      continue;
    }

    const videoFrames = instance.videoFramePngBase64 || [];

    if (videoFrames.length) {
      for (const frame of videoFrames) {
        images.push({
          mimeType: instance.mimeType || "image/png",
          data: frame,
          mediaType: "video-frame",
          source: {
            orthancInstanceId: instance.orthancInstanceId,
            index: instance.index,
            selectedIndex: instance.selectedIndex,
            seriesDescription: instance.metadata?.SeriesDescription,
            bodyPartExamined: instance.metadata?.BodyPartExamined,
          },
        });
      }
      continue;
    }

    if (instance.imagePngBase64) {
      images.push({
        mimeType: instance.mimeType || "image/png",
        data: instance.imagePngBase64,
        mediaType: instance.mediaType || "image",
        source: {
          orthancInstanceId: instance.orthancInstanceId,
          index: instance.index,
          selectedIndex: instance.selectedIndex,
          seriesDescription: instance.metadata?.SeriesDescription,
          bodyPartExamined: instance.metadata?.BodyPartExamined,
        },
      });
    }
  }

  return images;
}

function buildExtractorPayload(reqBody, forceImages, env = process.env) {
  const { studyInstanceUid, orthancStudyId } = normalizeStudyIdentifiers(reqBody);
  const { orthancUrl, orthancUsername, orthancPassword } = getRuntimeConfig(env);

  return {
    studyInstanceUid: studyInstanceUid || undefined,
    orthancStudyId: orthancStudyId || undefined,
    includeImages: forceImages ? true : Boolean(reqBody?.includeImages ?? true),
    maxImages: safeInt(reqBody?.maxImages, 6, 1, 12),
    maxVideoFrames: safeInt(reqBody?.maxVideoFrames, 3, 1, 8),
    imageFormat: reqBody?.imageFormat || (reqBody?.aiCompactImages ? "jpeg" : "png"),
    maxDimension: safeInt(reqBody?.maxDimension, reqBody?.aiCompactImages ? 384 : 1024, 128, 1024),
    jpegQuality: safeInt(reqBody?.jpegQuality, 70, 30, 95),
    orthanc: {
      url: orthancUrl,
      username: orthancUsername,
      password: orthancPassword,
    },
  };
}

function resolveVisionDomain({
  requestedDomain = null,
  modality = "",
  bodyPart = "",
  studyDesc = "",
  seriesDesc = "",
}) {
  if (requestedDomain) {
    return {
      domain: String(requestedDomain).trim().toLowerCase(),
      domainMismatchNote: "",
      effectiveModality: modality,
    };
  }

  const combined = `${studyDesc} ${bodyPart} ${seriesDesc}`;
  const effectiveModality =
    modality ||
    (studyDesc.startsWith("CT ") ||
    studyDesc.includes(" CT ") ||
    studyDesc.includes("CT/") ||
    studyDesc.includes("/CT")
      ? "CT"
      : "") ||
    (studyDesc.startsWith("MR ") || studyDesc.includes(" MR ") || studyDesc.includes("MRI")
      ? "MR"
      : "");

  let domain = null;
  let domainMismatchNote = "";

  const isWholeBody =
    /WHOLE BODY|TOTAL BODY|SKULL BASE TO MID-THIGH|SKULL BASE TO MID THIGH|PET-CT|PET CT|\bWB\b/.test(
      combined
    );
  const isBrain = /HEAD|BRAIN|SKULL|CRANIAL|CEREBR/.test(combined);
  const isChest = /CHEST|LUNG|THORAX|THORAC|PULMON|ANGIOGRAPH/.test(combined);
  const isAbdomen = /ABDOMEN|ABDOMINAL|PELVI|LIVER|KIDNEY|RENAL|SPLEEN|PANCREA/.test(combined);
  const isExtremity =
    /THIGH|FEMUR|TIBIA|EXTREM|SPINE|LUMBAR|CERVICAL|HIP|KNEE|ANKLE|SHOULDER|ARM|LEG|FOOT|HAND/.test(
      combined
    );

  if (effectiveModality === "CT" || effectiveModality === "MR" || effectiveModality === "MRI") {
    if (isWholeBody) {
      domainMismatchNote =
        "Studi ini merupakan pemindaian area luas (Whole Body/PET-CT). Analisis dialihkan untuk dianalisis secara visual langsung oleh MedGemma karena mencakup banyak area tubuh.";
    } else {
      const bodyPartChest = /CHEST|LUNG|THORAX|THORAC|PULMON/.test(bodyPart);
      const bodyPartBrain = /HEAD|BRAIN|SKULL|CRANIAL|CEREBR/.test(bodyPart);

      if (bodyPartChest || (!bodyPartBrain && isChest)) {
        domain = /NODUL|NODULE|SOLITER|MONAI/.test(combined) ? "ct_chest_nodule" : "ct_chest";
      } else if (bodyPartBrain || isBrain) {
        domain = /STROKE|INFARK|ISKEMIK|LCNN|BEIT/.test(combined)
          ? "ct_brain_stroke"
          : "ct_brain";
      } else if (isAbdomen || isExtremity) {
        domainMismatchNote = `Tidak ada model AI Vision yang terkonfigurasi untuk area tubuh ini (${studyDesc || bodyPart || "Umum"}).`;
      } else {
        domainMismatchNote = `Tidak dapat menentukan area tubuh secara spesifik dari deskripsi studi "${studyDesc}".`;
      }
    }
  } else if (effectiveModality === "ES") {
    domain = "endoscopy";
  } else if (effectiveModality === "ECG" || effectiveModality === "EKG") {
    domain = "ecg";
  } else if (["CR", "DX", "PX", "XA"].includes(effectiveModality)) {
    domain = /TB|TBC|TUBERCULOSIS|FLEK/.test(combined) ? "xray_tuberculosis" : "xray";
  }

  return { domain, domainMismatchNote, effectiveModality };
}

function formatOnnxFindingsText(onnxResult, domain, domainMismatchNote) {
  if (onnxResult && onnxResult.status === "ok" && onnxResult.analyzedFiles) {
    let autoMismatchDetected = false;
    const findingsList = [];

    for (const file of onnxResult.analyzedFiles) {
      if (file.findings && file.findings.length > 0) {
        const sorted = [...file.findings].sort((a, b) => b.confidence - a.confidence);
        const top = sorted[0];
        const isNormal = (top.label || "").toLowerCase() === "normal";
        const allLowConf = sorted.every((f) => f.confidence < 0.65);
        if (allLowConf && !isNormal) {
          autoMismatchDetected = true;
        }

        const fileFindings = sorted
          .map((f) => {
            const labelLower = (f.label || "").toLowerCase();
            const pct = f.confidence * 100;
            let qualitative;
            if (labelLower === "normal" || labelLower === "norm") {
              qualitative =
                pct >= 70
                  ? "Kondisi diindikasikan Normal"
                  : "Kondisi tidak dapat ditentukan dengan jelas";
            } else if (pct >= 70) {
              qualitative = `Indikasi kuat ${f.label}`;
            } else if (pct >= 50) {
              qualitative = `Ada indikasi ${f.label}, perlu evaluasi lebih lanjut`;
            } else {
              qualitative = `Temuan minor ${f.label}, tidak cukup spesifik`;
            }
            return `- ${qualitative}`;
          })
          .join("\n");
        findingsList.push(fileFindings);
      }
    }

    let text =
      findingsList.length > 0
        ? `Model AI Vision (${domain}):\n${findingsList.join("\n\n")}`
        : `Model AI Vision (${domain}): Tidak ditemukan kelainan signifikan oleh AI Vision (ONNX).`;

    if (domainMismatchNote) {
      text += `\n\nPeringatan Mismatch Model: ${domainMismatchNote}`;
    } else if (autoMismatchDetected) {
      text +=
        "\n\nPeringatan Mismatch Model: Semua nilai keyakinan model AI Vision rendah, yang mengindikasikan bahwa model mungkin tidak sesuai dengan jenis atau area gambar yang dianalisis. Hasil ONNX perlu diinterpretasikan dengan hati-hati.";
    }
    return text;
  }

  if (onnxResult && onnxResult.status === "domain_mismatch") {
    return `Peringatan Mismatch Kritis: ${onnxResult.warning || "Citra visual tidak sesuai dengan jenis pemeriksaan model AI."}`;
  }
  if (onnxResult && onnxResult.status === "model_not_configured") {
    return `Peringatan: Model AI Vision tidak terkonfigurasi untuk domain ini. ${onnxResult.warning || ""}`;
  }
  return "AI Vision tidak berhasil menganalisis gambar.";
}

function classifySeverity(label, confidence) {
  const normalized = String(label || "").toLowerCase();
  if (normalized === "normal" || normalized === "norm") return "normal";
  if (confidence >= 0.7) return "high";
  if (confidence >= 0.5) return "moderate";
  return "low";
}

function formatAgentVisionResult({
  studyId,
  modality,
  domain,
  onnxResult,
  onnxFindingsText,
  warning,
}) {
  const rawFindings = [];
  for (const file of onnxResult?.analyzedFiles || []) {
    for (const item of file.findings || []) {
      const confidence = Number(item.confidence ?? item.probability ?? 0);
      rawFindings.push({
        finding: item.label || item.finding || "Unknown",
        severity: classifySeverity(item.label || item.finding, confidence),
        probability: Number(confidence.toFixed(4)),
      });
    }
  }

  rawFindings.sort((a, b) => b.probability - a.probability);
  const topFinding = rawFindings[0];

  return {
    studyId,
    modelUsed: domain || "none",
    modality: modality || undefined,
    status: onnxResult?.status || "unknown",
    prediction: topFinding
      ? topFinding.finding
      : onnxResult?.status === "domain_mismatch"
        ? "DOMAIN_MISMATCH"
        : onnxResult?.status === "model_not_configured"
          ? "MODEL_NOT_CONFIGURED"
          : "NO_SIGNIFICANT_FINDING",
    confidence: topFinding ? topFinding.probability : 0,
    findings: rawFindings,
    findingsText: onnxFindingsText,
    recommendationAlert: warning || onnxResult?.warning || undefined,
  };
}

async function analyzeWithOnnx(
  images,
  domain = "xray",
  { env = process.env, httpClient = axios } = {}
) {
  const { orthancUrl, orthancUsername, orthancPassword, visionServiceUrl } = getRuntimeConfig(env);

  try {
    const form = new FormData();
    form.append("domain", domain);
    form.append("metadata", JSON.stringify({ source: "pacs-orchestrator" }));

    for (let i = 0; i < images.length; i++) {
      let buffer;
      let mime = images[i].mimeType || "image/png";
      let filename = `frame_${i}.${mime.split("/")[1] || "png"}`;

      if (RAW_DICOM_DOMAINS.has(domain) || images[i].mediaType === "waveform") {
        const authB64 = Buffer.from(`${orthancUsername}:${orthancPassword}`).toString("base64");
        const instanceId = images[i].orthancInstanceId || images[i].source?.orthancInstanceId;
        const fileResponse = await httpClient.get(`${orthancUrl}/instances/${instanceId}/file`, {
          headers: { Authorization: `Basic ${authB64}` },
          responseType: "arraybuffer",
          timeout: 15000,
        });

        buffer = Buffer.from(fileResponse.data);
        mime = "application/dicom";
        filename = `${domain}_${i}.dcm`;
      } else {
        buffer = Buffer.from(images[i].data, "base64");
      }

      form.append("files", buffer, {
        filename,
        contentType: mime,
      });
    }

    const onnxResponse = await httpClient.post(`${visionServiceUrl}/analyze`, form, {
      headers: form.getHeaders(),
      maxContentLength: 80 * 1024 * 1024,
      maxBodyLength: 80 * 1024 * 1024,
      timeout: 25000,
    });

    return onnxResponse.data;
  } catch (error) {
    const detail = error.response?.data?.detail || error.response?.data || error.message;
    console.error("ONNX Vision service error:", {
      domain,
      detail,
      status: error.response?.status,
    });
    return {
      status: "error",
      error: typeof detail === "string" ? detail : JSON.stringify(detail),
      domain,
    };
  }
}

function buildAnalysisPrompt(userPrompt, decodedStudy, onnxFindingsText) {
  const prompt =
    userPrompt ||
    "Berikan kesimpulan hasil pemeriksaan dari study DICOM ini berdasarkan metadata dan gambar yang tersedia.";

  return [
    prompt,
    "",
    "Gunakan konteks DICOM berikut sebagai dasar analisis.",
    decodedStudy.contextText || "",
    "",
    onnxFindingsText ? `Hasil Temuan Analisis AI Vision (ONNX):\n${onnxFindingsText}\n` : "",
    "Tulis jawaban dalam bahasa Indonesia. Jelaskan temuan visual yang tampak, keterbatasan analisis AI, dan jangan menyatakan diagnosis final tanpa validasi dokter/radiolog.",
  ].join("\n");
}

function stripImageData(decodedStudy) {
  return {
    ...decodedStudy,
    instances: (decodedStudy.instances || []).map((instance) => ({
      ...instance,
      imagePngBase64: instance.imagePngBase64
        ? `[omitted:${instance.imagePngBase64.length}]`
        : undefined,
      videoFramePngBase64: instance.videoFramePngBase64
        ? instance.videoFramePngBase64.map((frame) => `[omitted:${frame.length}]`)
        : undefined,
    })),
  };
}

async function defaultPostToAi(aiUrl, payload) {
  const headers = { "Content-Type": "application/json" };
  if (aiUrl === process.env.VISMED_AI_URL && process.env.VISMED_INTERNAL_TOKEN) {
    headers["X-Vismed-Internal-Token"] = process.env.VISMED_INTERNAL_TOKEN;
  }
  const response = await fetch(aiUrl, {
    method: "POST",
    headers,
    redirect: "error",
    body: JSON.stringify(payload),
  });

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    data = { raw: text };
  }

  if (!response.ok) {
    const detail =
      typeof data === "object" ? JSON.stringify(data).slice(0, 1000) : String(data).slice(0, 1000);
    throw new Error(`AI endpoint error ${response.status}: ${detail}`);
  }

  return data;
}

async function executeStudyOnnxPipeline(reqBody, { env = process.env, extractor, httpClient = axios } = {}) {
  const { resolvedStudyId } = normalizeStudyIdentifiers(reqBody);
  const decodedStudy = extractor(buildExtractorPayload(reqBody, true, env));
  const images = collectImages(decodedStudy);

  if (!images.length) {
    return {
      emptyImages: true,
      decodedStudy,
      images,
      studyId: resolvedStudyId,
    };
  }

  const metadata = decodedStudy.studyMetadata || {};
  const instances = decodedStudy.instances || [];
  const instanceMeta = instances[0]?.metadata || {};

  const modality = String(
    instanceMeta.Modality || metadata.Modality || reqBody?.modality || ""
  )
    .toUpperCase()
    .trim();
  const bodyPart = String(
    instanceMeta.BodyPartExamined || metadata.BodyPartExamined || reqBody?.bodyPart || ""
  )
    .toUpperCase()
    .trim();
  const studyDesc = String(metadata.StudyDescription || "").toUpperCase().trim();
  const seriesDesc = String(instanceMeta.SeriesDescription || "").toUpperCase().trim();

  const { domain, domainMismatchNote, effectiveModality } = resolveVisionDomain({
    requestedDomain: reqBody?.domain || null,
    modality,
    bodyPart,
    studyDesc,
    seriesDesc,
  });

  let onnxResult = null;
  let onnxFindingsText = "";
  if (domain) {
    onnxResult = await analyzeWithOnnx(images, domain, { env, httpClient });
    onnxFindingsText = formatOnnxFindingsText(onnxResult, domain, domainMismatchNote);
  } else {
    onnxResult = {
      status: "model_not_configured",
      warning:
        domainMismatchNote ||
        "Tidak ada model AI Vision khusus yang terkonfigurasi untuk pemeriksaan ini.",
    };
    onnxFindingsText =
      "Model AI Vision (Tidak Aktif): Pemeriksaan ini dialihkan untuk dianalisis secara visual langsung oleh MedGemma karena tidak ada model ONNX khusus yang terkonfigurasi di backend.";
  }

  const studyId =
    decodedStudy.selectedStudyInstanceUid ||
    decodedStudy.studyInstanceUid ||
    decodedStudy.selectedOrthancStudyId ||
    decodedStudy.orthancStudyId ||
    resolvedStudyId;

  const agentResult = formatAgentVisionResult({
    studyId,
    modality: effectiveModality || modality,
    domain,
    onnxResult,
    onnxFindingsText,
    warning: domainMismatchNote || decodedStudy.warning,
  });

  return {
    emptyImages: false,
    studyId,
    domain,
    domainMismatchNote,
    decodedStudy,
    images,
    onnxResult,
    onnxFindingsText,
    agentResult,
  };
}

/**
 * Create router for DICOM decoding, ONNX orchestration, and AI study analysis.
 */
function createDecodeDicomRouter({
  env = process.env,
  execute = spawnSync,
  extractor,
  httpClient = axios,
  postToAi = defaultPostToAi,
} = {}) {
  const router = express.Router();
  const upload = multer({ dest: os.tmpdir() });
  const runStudyExtractor = extractor || ((payload) => runExtractor(payload, { env, execute }));

  router.get("/health", (req, res) => {
    const { visionServiceUrl } = getRuntimeConfig(env);
    res.json({
      status: "ok",
      service: "decode-dicom",
      visionServiceUrl,
    });
  });

  router.post("/study-context", (req, res) => {
    try {
      const { resolvedStudyId } = normalizeStudyIdentifiers(req.body);
      if (!resolvedStudyId) {
        return res.status(400).json({
          error: "studyInstanceUid atau orthancStudyId wajib diisi",
        });
      }

      const payload = buildExtractorPayload(req.body, false, env);
      const result = runStudyExtractor(payload);
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.post("/onnx-analyze", async (req, res) => {
    try {
      const { resolvedStudyId } = normalizeStudyIdentifiers(req.body);
      if (!resolvedStudyId) {
        return res.status(400).json({
          error: "studyId, studyInstanceUid, atau orthancStudyId wajib diisi",
        });
      }

      const pipeline = await executeStudyOnnxPipeline(req.body, {
        env,
        extractor: runStudyExtractor,
        httpClient,
      });

      if (pipeline.emptyImages) {
        return res.status(422).json({
          error: "Decode berhasil, tetapi tidak ada gambar/frame PNG yang bisa dikirim ke ONNX",
          ...selectedDebugFields(pipeline.decodedStudy),
          decodedStudy: stripImageData(pipeline.decodedStudy),
        });
      }

      if (pipeline.onnxResult?.status === "error") {
        return res.status(502).json({
          status: "error",
          studyId: pipeline.studyId,
          domain: pipeline.domain,
          error: pipeline.onnxResult.error || "ONNX Vision service gagal memproses study",
          onnxResult: pipeline.onnxResult,
        });
      }

      return res.json({
        status: "OK",
        studyId: pipeline.studyId,
        domain: pipeline.domain,
        sentImages: pipeline.images.length,
        ...selectedDebugFields(pipeline.decodedStudy),
        decodedStudy: req.body?.returnDecodedStudy
          ? pipeline.decodedStudy
          : stripImageData(pipeline.decodedStudy),
        onnxResult: pipeline.onnxResult,
        onnxFindingsText: pipeline.onnxFindingsText,
        agentResult: pipeline.agentResult,
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.post("/study-analysis", async (req, res) => {
    try {
      const { resolvedStudyId } = normalizeStudyIdentifiers(req.body);
      if (!resolvedStudyId) {
        return res.status(400).json({
          error: "studyInstanceUid atau orthancStudyId wajib diisi",
        });
      }

      const pipeline = await executeStudyOnnxPipeline(req.body, {
        env,
        extractor: runStudyExtractor,
        httpClient,
      });

      if (pipeline.emptyImages) {
        return res.status(422).json({
          error: "Decode berhasil, tetapi tidak ada gambar/frame PNG yang bisa dikirim ke AI",
          ...selectedDebugFields(pipeline.decodedStudy),
          decodedStudy: stripImageData(pipeline.decodedStudy),
        });
      }

      const { decodedStudy, images, onnxResult, onnxFindingsText, domain, agentResult } = pipeline;

      if (req.body?.skipAiCallback) {
        return res.json({
          status: "OK",
          studyId: pipeline.studyId,
          domain,
          sentImages: images.length,
          ...selectedDebugFields(decodedStudy),
          decodedStudy: req.body?.returnDecodedStudy
            ? decodedStudy
            : stripImageData(decodedStudy),
          onnxResult,
          onnxFindingsText,
          agentResult,
          aiResponse: null,
          aiError: null,
        });
      }

      const { aiChatbotUrl } = getRuntimeConfig(env);
      const aiUrl = req.body?.aiUrl || aiChatbotUrl;
      const prompt = buildAnalysisPrompt(req.body?.prompt, decodedStudy, onnxFindingsText);

      const aiPayload = {
        prompt,
        message: prompt,
        text: prompt,
        contextText: decodedStudy.contextText,
        images,
        image: req.body?.includeLegacyImageFields === false ? undefined : images[0]?.data,
        imagePngBase64:
          req.body?.includeLegacyImageFields === false ? undefined : images[0]?.data,
        study: {
          orthancStudyId: decodedStudy.orthancStudyId,
          studyInstanceUid: decodedStudy.studyInstanceUid,
          totalInstances: decodedStudy.totalInstances,
          sampledInstances: decodedStudy.sampledInstances,
          metadata: decodedStudy.studyMetadata,
        },
        decodedStudy: stripImageData(decodedStudy),
        onnxResult,
      };

      let aiResponse = null;
      let aiError = null;
      try {
        aiResponse = await postToAi(aiUrl, aiPayload);
      } catch (aiErr) {
        console.error("AI callback failed (non-fatal):", aiErr.message);
        aiError = aiErr.message;
      }

      return res.json({
        status: "OK",
        aiUrl,
        sentImages: images.length,
        ...selectedDebugFields(decodedStudy),
        decodedStudy: req.body?.returnDecodedStudy ? decodedStudy : stripImageData(decodedStudy),
        onnxResult,
        aiResponse,
        aiError,
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.post("/analyze-image", upload.single("image"), async (req, res) => {
    try {
      const file = req.file;
      const domain = req.body.domain || "xray";

      if (!file) {
        return res.status(400).json({ error: "File gambar wajib diunggah" });
      }

      const { visionServiceUrl } = getRuntimeConfig(env);
      const form = new FormData();
      form.append("domain", domain);
      form.append("metadata", JSON.stringify({ source: "pacs-orchestrator-raw-image" }));
      form.append("files", fs.createReadStream(file.path), {
        filename: file.originalname,
        contentType: file.mimetype,
      });

      const onnxResponse = await httpClient.post(`${visionServiceUrl}/analyze`, form, {
        headers: form.getHeaders(),
        maxContentLength: 80 * 1024 * 1024,
        maxBodyLength: 80 * 1024 * 1024,
        timeout: 25000,
      });

      return res.json(onnxResponse.data);
    } catch (err) {
      const detail = err.response?.data?.detail || err.response?.data || err.message;
      console.error("Gagal menganalisis gambar mentah:", detail);
      return res
        .status(500)
        .json({ error: typeof detail === "string" ? detail : JSON.stringify(detail) });
    } finally {
      if (req.file && fs.existsSync(req.file.path)) {
        try {
          fs.unlinkSync(req.file.path);
        } catch (_) {
          // Ignore temp cleanup failure
        }
      }
    }
  });

  return router;
}

const router = createDecodeDicomRouter();
router.createDecodeDicomRouter = createDecodeDicomRouter;
router.formatAgentVisionResult = formatAgentVisionResult;
router.normalizeStudyIdentifiers = normalizeStudyIdentifiers;
router.resolveVisionDomain = resolveVisionDomain;

module.exports = router;
