const { trimTrailingSlash } = require("../../config/env");
const axios = require("axios");
const { readFile } = require("node:fs/promises");
const aiChat = require("./aiChatClient");
const { buildOhifViewerLinks } = require("./dicomViewer");

function getErrorMessage(err) {
  const data = err.response?.data;

  if (typeof data === "string") {
    return data;
  }

  if (data?.error) {
    return data.error;
  }

  return err.message;
}

function logBackendError(scope, err) {
  console.error(`[${scope}]`, {
    status: err.response?.status,
    message: getErrorMessage(err),
    url: err.config?.url,
    baseURL: err.config?.baseURL,
  });
}

const DICOM_BRIDGE_URL = trimTrailingSlash(process.env.DICOM_BRIDGE_URL);
const DICOM_CONTEXT_ENABLED = process.env.DICOM_CONTEXT_ENABLED !== "false";

const DICOM_CONTEXT_MAX_STUDIES = Number(
  process.env.DICOM_CONTEXT_MAX_STUDIES || 1
);
const DICOM_EXTRACTOR_URL = trimTrailingSlash(
  process.env.DICOM_EXTRACTOR_URL ||
  (process.env.ENDPOINT
    ? `${trimTrailingSlash(process.env.ENDPOINT)}/decode-dicom`
    : "http://127.0.0.1:4000/api/decode-dicom")
);
const DICOM_ANALYSIS_URL = trimTrailingSlash(
  process.env.DICOM_ANALYSIS_URL ||
  `${DICOM_EXTRACTOR_URL}/study-analysis`
);
const VISMED_AI_URL = trimTrailingSlash(
  process.env.VISMED_AI_URL || "http://127.0.0.1:3000/ai/dicom-analysis"
);
const ORTHANC_URL = trimTrailingSlash(
  process.env.ORTHANC_URL || "http://127.0.0.1:8042"
);
const ORTHANC_USERNAME = process.env.ORTHANC_USERNAME || "";
const ORTHANC_PASSWORD = process.env.ORTHANC_PASSWORD || "";

const dicomBridgeInstance = axios.create({
  baseURL: DICOM_BRIDGE_URL,
  timeout: 60000,
});

const dicomExtractorInstance = axios.create({
  baseURL: DICOM_EXTRACTOR_URL,
  timeout: 90000,
});

const dicomAnalysisInstance = axios.create({
  timeout: 90000,
});

const orthancInstance = axios.create({
  baseURL: ORTHANC_URL,
  timeout: 60000,
  auth: {
    username: ORTHANC_USERNAME,
    password: ORTHANC_PASSWORD,
  },
});

function shouldUseDicomContext(prompt) {
  return /dicom|orthanc|pacs|patient|pasien|nama\s*pasien|study|studi|series|modality|modalitas|ct|mri|xray|rontgen|accession|rekam\s*medis|no\.?\s*rm|nomor\s*rm|medical\s*record/i.test(
    prompt
  );
}

function cleanDicomQueryToken(value) {
  const cleaned = String(value || "")
    .trim()
    .replace(/^[("'\[]+|[).,;:!?"'\]]+$/g, "");
  if (/^(pasien|patient|dengan|yang)$/i.test(cleaned)) {
    return "";
  }
  return cleaned;
}

function normalizeDicomDateQuery(value) {
  const cleaned = cleanDicomQueryToken(value).replace(/-/g, "");

  return /^(19|20)\d{6}$/.test(cleaned) ? cleaned : undefined;
}

function extractDicomQuery(prompt) {
  const patientIdMatch = prompt.match(
    /(?:patient\s*id|id\s*pasien|patientid|rekam\s*medis|no\.?\s*rm|nomor\s*rm|medical\s*record(?:\s*number)?|\bid\b)\s*(?:pasien|patient)?\s*[:=]?\s*([A-Za-z0-9_.-]+)/i
  );
  const patientNameMatch = prompt.match(
    /(?:nama\s*pasien|patient\s*name|name)\s*[:=]?\s*([A-Za-z0-9 ._^'-]+?)(?=\s+(?:dan|dengan|rekam\s*medis|no\.?\s*rm|nomor\s*rm|patient\s*id|id\s*pasien|medical\s*record)\b|$)/i
  );
  const patientNameFallbackMatch = prompt.match(
    /(?:pasien|patient)\s+(?:dengan\s+|yang\s+)?(?:nama\s+|id\s+|no\s+|nomor\s+|bernama\s+)?([A-Za-z0-9 ._^'-]+?)(?=\s+(?:untuk|dengan|yang|dan|berdasarkan|tolong|mohon|buat|berikan|rekam\s*medis|no\.?\s*rm|nomor\s*rm|patient\s*id|id\s*pasien|medical\s*record)\b|$)/i
  );
  const studyDateMatch = prompt.match(
    /(?:tanggal\s*studi|tanggal\s*pemeriksaan|study\s*date)\s*[:=]?\s*((?:19|20)\d{2}-?\d{2}-?\d{2})/i
  );
  const orthancStudyIdMatch = prompt.match(
    /(?:orthanc\s*study\s*id|orthancstudyid|id\s*studi\s*orthanc)\s*[:=]?\s*([A-Fa-f0-9-]{20,})/i
  );
  const studyInstanceUidMatch = prompt.match(
    /(?:study\s*instance\s*uid|studyinstanceuid)\s*[:=]?\s*(1(?:\.\d+){5,})/i
  );

  let patientId = cleanDicomQueryToken(patientIdMatch?.[1]);
  let patientName = cleanDicomQueryToken(
    patientNameMatch?.[1] || patientNameFallbackMatch?.[1]
  );

  // If name and id are the same token, it's actually an ID, so clear the name to avoid Orthanc AND-matching failures.
  if (patientId && patientName && patientId.toLowerCase() === patientName.toLowerCase()) {
    patientName = "";
  }

  return {
    patientId,
    patientName,
    studyDate: normalizeDicomDateQuery(studyDateMatch?.[1]),
    orthancStudyId: cleanDicomQueryToken(orthancStudyIdMatch?.[1]),
    studyInstanceUid: cleanDicomQueryToken(studyInstanceUidMatch?.[1]),
  };
}

function buildOrthancFindBody({
  patientId,
  patientName,
  studyDate,
  studyInstanceUid,
}) {
  const query = {};

  if (patientId) {
    query.PatientID = patientId.includes("*") ? patientId : `*${patientId}*`;
  }

  if (patientName) {
    query.PatientName = patientName.includes("*")
      ? patientName
      : `*${patientName}*`;
  }

  if (studyDate) {
    query.StudyDate = studyDate;
  }

  if (studyInstanceUid) {
    query.StudyInstanceUID = studyInstanceUid;
  }

  return {
    Level: "Study",
    Query: query,
    Expand: true,
  };
}

function buildPatientNameSearchVariants(patientName) {
  const cleanName = String(patientName || "").trim();

  if (!cleanName) {
    return [];
  }

  const tokens = cleanName
    .split(/[\s^]+/)
    .map((token) => token.trim())
    .filter(Boolean);
  const variants = [
    cleanName,
    tokens.join("*"),
    tokens.join("^"),
  ].filter(Boolean);

  return Array.from(
    new Set(
      variants.map((variant) =>
        variant.includes("*") ? variant : `*${variant}*`
      )
    )
  );
}

async function findOrthancStudies(query) {
  const patientNameVariants = buildPatientNameSearchVariants(query.patientName);
  const searches = patientNameVariants.length
    ? patientNameVariants.map((patientName) => ({
      ...query,
      patientName,
    }))
    : [query];
  const studiesById = new Map();

  for (const search of searches) {
    const response = await orthancInstance.post(
      "/tools/find",
      buildOrthancFindBody(search)
    );
    const studies = Array.isArray(response.data) ? response.data : [];

    studies.forEach((study) => {
      if (study.ID) {
        studiesById.set(study.ID, study);
      }
    });

    if (studiesById.size) {
      break;
    }
  }

  // Fallback: If no studies found by patientName, and patientId wasn't explicitly searched,
  // try treating the patientName query as a patientId.
  if (!studiesById.size && query.patientName && !query.patientId) {
    try {
      const response = await orthancInstance.post(
        "/tools/find",
        buildOrthancFindBody({ ...query, patientId: query.patientName, patientName: undefined })
      );
      const studies = Array.isArray(response.data) ? response.data : [];
      studies.forEach((study) => {
        if (study.ID) {
          studiesById.set(study.ID, study);
        }
      });
    } catch (err) {
      console.error("Fallback PatientID search failed:", err.message);
    }
  }

  return Array.from(studiesById.values());
}

async function getOrthancStudyById(orthancStudyId) {
  if (!orthancStudyId) {
    return null;
  }

  const response = await orthancInstance.get(
    `/studies/${encodeURIComponent(orthancStudyId)}`
  );

  return response.data;
}

function removeLargeDicomPayload(value) {
  if (typeof value === "string") {
    return value.length > 500 ? `[payload dihapus, ${value.length} karakter]` : value;
  }

  if (Array.isArray(value)) {
    if (
      value.length &&
      value.every((item) => typeof item === "string" && item.length > 500)
    ) {
      return `[${value.length} payload media base64 dihapus]`;
    }

    return value.map(removeLargeDicomPayload);
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !/base64|png|jpeg|pixeldata|thumbnail/i.test(key))
        .map(([key, item]) => [key, removeLargeDicomPayload(item)])
    );
  }

  return value;
}

function pickFields(source, fields) {
  if (!source || typeof source !== "object") {
    return {};
  }

  return Object.fromEntries(
    fields
      .filter((field) => source[field] !== undefined && source[field] !== "")
      .map((field) => [field, source[field]])
  );
}

function summarizeExtractorContext(data) {
  const studyMetadata = pickFields(data?.studyMetadata, [
    "PatientID",
    "PatientName",
    "PatientBirthDate",
    "PatientSex",
    "StudyDate",
    "StudyTime",
    "StudyDescription",
    "Modality",
    "BodyPartExamined",
    "SeriesDescription",
    "Rows",
    "Columns",
    "PixelSpacing",
    "PhotometricInterpretation",
    "TransferSyntaxUID",
  ]);
  const instances = Array.isArray(data?.instances) ? data.instances : [];
  const mediaTypes = Array.from(
    new Set(instances.map((item) => item.mediaType).filter(Boolean))
  );

  return {
    status: data?.status,
    orthancStudyId: data?.orthancStudyId,
    studyInstanceUid: data?.studyInstanceUid,
    totalInstances: data?.totalInstances,
    sampledInstances: data?.sampledInstances,
    studyMetadata,
    mediaTypes,
    sampleInstanceMetadata: pickFields(instances[0]?.metadata, [
      "Modality",
      "SeriesDescription",
      "BodyPartExamined",
      "Rows",
      "Columns",
      "PixelSpacing",
      "PhotometricInterpretation",
    ]),
  };
}

function summarizeStudyAnalysis(data) {
  const cleanedData = removeLargeDicomPayload(data);
  const decodedStudy = cleanedData?.decodedStudy || cleanedData;
  const baseContext = summarizeExtractorContext(decodedStudy);
  const aiResponse = data?.aiResponse || cleanedData?.aiResponse || {};

  return {
    ...baseContext,
    sentImages: cleanedData?.sentImages,
    onnxResult: cleanedData?.onnxResult || data?.onnxResult,
    analysis: pickFields(cleanedData, [
      "summary",
      "impression",
      "findings",
      "clinicalFindings",
      "analysis",
      "result",
      "diagnosis",
      "recommendation",
      "limitations",
      "confidence",
      "events",
    ]),
    aiResponse: pickFields(aiResponse, [
      "response",
      "summary",
      "impression",
      "findings",
      "analysis",
      "result",
      "limitations",
    ]),
  };
}

function summarizeOrthancStudy(study) {
  return {
    orthancStudyId: study.ID,
    isStable: study.IsStable,
    lastUpdate: study.LastUpdate,
    studyTags: study.MainDicomTags,
    patientTags: study.PatientMainDicomTags,
    seriesCount: Array.isArray(study.Series) ? study.Series.length : undefined,
  };
}

function summarizeStudyCandidate(study) {
  const studyTags = study.MainDicomTags || {};
  const patientTags = study.PatientMainDicomTags || {};

  return {
    orthancStudyId: study.ID,
    patientName: patientTags.PatientName,
    patientId: patientTags.PatientID,
    patientSex: patientTags.PatientSex,
    studyDate: studyTags.StudyDate,
    studyTime: studyTags.StudyTime,
    modality: studyTags.Modality,
    studyDescription: studyTags.StudyDescription,
    studyInstanceUid: studyTags.StudyInstanceUID,
    seriesCount: Array.isArray(study.Series) ? study.Series.length : undefined,
    lastUpdate: study.LastUpdate,
  };
}

function hasSpecificStudySelector(query) {
  return Boolean(query.orthancStudyId || query.studyInstanceUid);
}

function buildStudyDisambiguationContext(query, studies) {
  return JSON.stringify(
    {
      source: "Orthanc study candidates",
      disambiguationRequired: true,
      query,
      studiesFound: studies.length,
      candidates: studies.map(summarizeStudyCandidate),
      instruction:
        "Ditemukan lebih dari satu studi untuk query ini. Jangan membuat kesimpulan pemeriksaan sebelum user memilih salah satu OrthancStudyId, StudyInstanceUID, atau tanggal/deskripsi studi yang spesifik.",
    },
    null,
    2
  );
}

async function getExtractorContext(query) {
  if (!DICOM_EXTRACTOR_URL || !ORTHANC_URL) {
    return "";
  }

  const studies = query.orthancStudyId
    ? [await getOrthancStudyById(query.orthancStudyId)]
    : await findOrthancStudies(query);

  if (!studies.length) {
    return JSON.stringify(
      {
        source: "Orthanc + decode-dicom extractor",
        query,
        studiesFound: 0,
        instruction:
          "Pasien atau studi tidak ditemukan di Orthanc. Jangan mengarang kesimpulan medis.",
      },
      null,
      2
    );
  }

  if (studies.length > 1 && !hasSpecificStudySelector(query)) {
    return buildStudyDisambiguationContext(query, studies);
  }

  const selectedStudies = studies.slice(0, Math.max(DICOM_CONTEXT_MAX_STUDIES, 1));
  const extractedStudies = await Promise.all(
    selectedStudies.map(async (study) => {
      try {
        const response = await dicomAnalysisInstance.post(
          DICOM_ANALYSIS_URL,
          {
            orthancStudyId: study.ID,
            aiUrl: VISMED_AI_URL,
            skipDicomContext: true,
          }
        );

        return {
          orthanc: summarizeOrthancStudy(study),
          extracted: summarizeStudyAnalysis(response.data),
        };
      } catch (err) {
        logBackendError("DICOM_STUDY_ANALYSIS", err);

        return {
          orthanc: summarizeOrthancStudy(study),
          analysisError:
            "Endpoint analisis DICOM belum dapat membaca studi ini. Gunakan hanya metadata Orthanc yang tersedia.",
        };
      }
    })
  );
  const ohifViewerLinks = buildOhifViewerLinks(extractedStudies);

  return JSON.stringify(
    {
      source: "Orthanc + decode-dicom study-analysis",
      query,
      studiesFound: studies.length,
      studiesReturned: extractedStudies.length,
      studies: extractedStudies,
      ohifViewerLinks,
      clinicalSafety:
        "Kesimpulan klinis hanya boleh dibuat dari hasil study-analysis/findings yang tersedia. Jika analisis gagal atau hanya metadata tersedia, jangan membuat diagnosis radiologi.",
    },
    null,
    2
  );
}

async function getDicomContext(prompt) {
  if (!DICOM_CONTEXT_ENABLED || !shouldUseDicomContext(prompt)) {
    return "";
  }

  const query = extractDicomQuery(prompt);
  const { patientId, patientName } = query;

  if (!patientId && !patientName && !query.orthancStudyId && !query.studyInstanceUid) {
    return [
      "User menanyakan data DICOM/PACS, tetapi belum memberikan patient ID atau nama pasien yang spesifik.",
      "Minta user menyertakan patient ID atau nama pasien agar data Orthanc bisa dicari.",
    ].join("\n");
  }

  try {
    const extractorContext = await getExtractorContext(query);

    if (extractorContext) {
      return extractorContext;
    }
  } catch (err) {
    logBackendError("DICOM_EXTRACTOR", err);
  }

  if (!DICOM_BRIDGE_URL) {
    return [
      "Data DICOM/PACS diminta, tetapi extractor DICOM atau Orthanc belum dapat diakses saat ini.",
      "Jangan mengarang data pasien. Sampaikan bahwa data PACS belum tersedia dan minta user mencoba kembali setelah koneksi diperiksa.",
    ].join("\n");
  }

  try {
    if (patientId) {
      const [patients, studies] = await Promise.all([
        dicomBridgeInstance.get("/patients", {
          params: {
            patientId,
            attributePreset: "standard",
          },
        }),
        dicomBridgeInstance.get("/studies", {
          params: {
            patientId,
          },
        }),
      ]);
      const ohifViewerLinks = buildOhifViewerLinks(studies.data);

      return JSON.stringify(
        {
          source: "Orthanc via dicom-mcp",
          query: { patientId },
          patients: patients.data,
          studies: studies.data,
          ohifViewerLinks,
        },
        null,
        2
      );
    }

    const namePattern = patientName.includes("*") ? patientName : `${patientName}*`;
    const patients = await dicomBridgeInstance.get("/patients", {
      params: {
        name: namePattern,
        attributePreset: "standard",
      },
    });

    return JSON.stringify(
      {
        source: "Orthanc via dicom-mcp",
        query: { patientName, namePattern },
        patients: patients.data,
      },
      null,
      2
    );
  } catch (err) {
    logBackendError("DICOM_MCP_BRIDGE", err);

    return [
      "Data DICOM/PACS diminta, tetapi data belum dapat diakses saat ini.",
      "Jangan mengarang data pasien. Sampaikan bahwa data PACS belum tersedia dan minta user mencoba kembali setelah koneksi diperiksa.",
    ].join("\n");
  }
}

async function fetchStudyImages(orthancStudyId) {
  try {
    const response = await dicomExtractorInstance.post("/study-context", {
      orthancStudyId,
      maxImages: 1, // We only need 1 representative image to avoid context bloat
      includeImages: true,
      aiCompactImages: true, // Uses lower dimensions/JPEG quality to save memory
    });
    const images = [];
    if (response.data && Array.isArray(response.data.instances)) {
      for (const instance of response.data.instances) {
        if (instance.imagePngBase64) {
          images.push(instance.imagePngBase64);
        } else if (Array.isArray(instance.videoFramePngBase64) && instance.videoFramePngBase64.length > 0) {
          images.push(instance.videoFramePngBase64[0]);
        }
        if (images.length >= 1) break;
      }
    }
    return images;
  } catch (err) {
    console.error("Failed to fetch study images for chatbot:", err.message);
    return [];
  }
}

function detectDomainFromPrompt(promptLower) {
  if (promptLower.includes("brain") || promptLower.includes("otak") || promptLower.includes("kepala")) {
    return "ct_brain";
  }
  if (promptLower.includes("ct chest") || promptLower.includes("ct dada") || promptLower.includes("ct scan") || promptLower.includes("paru")) {
    return "ct_chest";
  }
  if (promptLower.includes("ekg") || promptLower.includes("ecg")) {
    return "ecg";
  }
  if (promptLower.includes("endoskopi") || promptLower.includes("endoscopy") || promptLower.includes("lambung") || promptLower.includes("kolon")) {
    return "endoscopy";
  }
  return null;
}

async function resolveChatContext({ prompt, domain, uploadedTempFiles, chatbotImages }) {
  let uploadedStudyId = null;
  let rawImageDomain = null;
  let rawImageOnnxResult = null;

  if (uploadedTempFiles.length > 0) {
    const dcmFile = uploadedTempFiles.find(
      (f) =>
        f.originalname.toLowerCase().endsWith(".dcm") ||
        f.mimetype === "application/dicom"
    );
    if (dcmFile) {
      try {
        const fileBuffer = await readFile(dcmFile.path);
        const uploadRes = await orthancInstance.post("/instances", fileBuffer, {
          headers: { "Content-Type": "application/octet-stream" },
          maxContentLength: Infinity,
          maxBodyLength: Infinity,
        });
        if (uploadRes.data && uploadRes.data.ParentStudy) {
          uploadedStudyId = uploadRes.data.ParentStudy;
          console.log("Successfully uploaded DICOM, got parent study:", uploadedStudyId);
        }
      } catch {
        throw new aiChat.ChatError(502, "Unggahan DICOM gagal diproses oleh Orthanc.");
      }
    } else {
      // Look for standard image file (PNG/JPG/JPEG)
      const rawImgFile = uploadedTempFiles.find(
        (f) =>
          f.originalname.toLowerCase().endsWith(".png") ||
          f.originalname.toLowerCase().endsWith(".jpg") ||
          f.originalname.toLowerCase().endsWith(".jpeg")
      );
      if (rawImgFile) {
        try {
          // [ISU 5] Domain priority: form field > prompt keyword > fallback xray
          const formDomain = domain;
          rawImageDomain = formDomain || detectDomainFromPrompt(prompt.toLowerCase()) || "xray";

          console.log(`[handleChatbot] Raw image upload detected. Target domain: ${rawImageDomain} (source: ${formDomain ? 'form' : 'keyword/fallback'})`);

          // Send to VM /analyze-image
          const fileBuffer = await readFile(rawImgFile.path);
          const png = fileBuffer.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
          const jpeg = fileBuffer.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"));
          if (!(rawImgFile.mimetype === "image/png" ? png : jpeg)) {
            throw new aiChat.ChatError(415, "Isi gambar tidak sesuai tipe berkas.");
          }
          chatbotImages.push(fileBuffer.toString("base64"));
          const blob = new Blob([fileBuffer], { type: rawImgFile.mimetype });
          const formData = new global.FormData();
          formData.append("domain", rawImageDomain);
          formData.append("image", blob, rawImgFile.originalname);

          const vmAnalyzeUrl = `${DICOM_EXTRACTOR_URL}/analyze-image`;
          console.log(`[handleChatbot] Sending raw image to VM: ${vmAnalyzeUrl}`);
          const vmRes = await axios.post(vmAnalyzeUrl, formData, {
            headers: {
              "Content-Type": "multipart/form-data"
            },
            maxContentLength: 80 * 1024 * 1024,
            maxBodyLength: 80 * 1024 * 1024,
            timeout: 30000,
          });

          rawImageOnnxResult = vmRes.data;
        } catch (err) {
          if (err instanceof aiChat.ChatError || !chatbotImages.length) throw err;
          console.error("Gagal melakukan analisis gambar mentah via VM:", err.message);
        }
      }
    }
  }

  let dicomContext = "";
  if (uploadedStudyId) {
    dicomContext = await getExtractorContext({ orthancStudyId: uploadedStudyId });
  } else if (rawImageOnnxResult?.status) {
    // Build synthetic context for raw image analysis so we don't query Orthanc
    dicomContext = JSON.stringify({
      source: "Raw image analysis upload",
      studiesFound: 1,
      studies: [
        {
          extracted: {
            studyMetadata: {
              StudyDescription: `Raw Image Upload (${rawImageDomain.toUpperCase()})`,
              Modality: rawImageDomain.toUpperCase().startsWith("CT") ? "CT" : "DX",
            },
            sentImages: 1,
            onnxResult: rawImageOnnxResult,
          }
        }
      ],
      ohifViewerLinks: []
    }, null, 2);
  } else {
    // No file upload: perform RAG search based on prompt
    dicomContext = await getDicomContext(prompt);
  }
  return dicomContext;
}

module.exports = {
  extractDicomQuery,
  fetchStudyImages,
  resolveChatContext,
};
