const { getConfig, requireEndpoint } = require("../config/env");
const {
  createMwlInGateway,
  fetchMwlFromGateway,
} = require("../services/integrations/gatewayClient");
const { createSimDbClient } = require("../services/worklist/simDb");
const { getBodyValue, sendUpstreamError } = require("../utils/requestHelpers");

const ALLOWED_MODALITIES = new Set(["CT", "MR", "ES", "CR", "XC", "XR", "US", "DX"]);
const REQUIRED_MWL_FIELDS = [
  "patientID",
  "patientName",
  "birthDate",
  "accessionNumber",
  "scheduleDate",
  "scheduleTime",
];

function formatDate(value, fallback = "") {
  if (!value) return fallback;
  return String(value).replaceAll("-", "");
}

function formatTime(value, fallback = "100000") {
  if (!value) return fallback;
  if (/^\d{6}$/.test(value)) return value;
  if (/^\d{4}$/.test(value)) return `${value}00`;
  const [hour = "00", minute = "00", second = "00"] = String(value).split(":");
  return `${hour.padStart(2, "0")}${minute.padStart(2, "0")}${second.padStart(2, "0")}`;
}

function validateModality(value) {
  const modality = String(value || "CT").toUpperCase();
  if (!ALLOWED_MODALITIES.has(modality)) {
    throw Object.assign(new Error("Modalitas tidak didukung"), { statusCode: 400 });
  }
  return modality;
}

function normalizePatientName(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, "^");
}

function normalizeMwlPayload(body) {
  return {
    patientID: getBodyValue(body, "patientID"),
    patientName: normalizePatientName(getBodyValue(body, "patientName")),
    birthDate: formatDate(getBodyValue(body, "birthDate")),
    sex: getBodyValue(body, "sex") || "M",
    accessionNumber: getBodyValue(body, "accessionNumber"),
    procedureDesc: getBodyValue(body, "procedureDesc") || "GENERAL CHECK",
    scheduleDate: formatDate(getBodyValue(body, "scheduleDate")),
    scheduleTime: formatTime(getBodyValue(body, "scheduleTime"), ""),
    aet: getBodyValue(body, "aet") || "MODALITY1",
    modality: validateModality(getBodyValue(body, "modality")),
    technologist1: getBodyValue(body, "technologist1"),
    technologist2: getBodyValue(body, "technologist2"),
    room: getBodyValue(body, "room"),
    radiologist: getBodyValue(body, "radiologist"),
  };
}

function getMissingFields(payload) {
  return REQUIRED_MWL_FIELDS.filter((field) => !payload[field]);
}

function wantsHtml(req) {
  return (
    req.headers.accept?.includes("text/html") &&
    !req.headers.accept?.includes("application/json")
  );
}

/**
 * Create HTTP handlers for MWL listing, legacy echo, and MWL simulation submission.
 */
function createWorklistController({
  configProvider = getConfig,
  fetchMwlFn = fetchMwlFromGateway,
  createMwlFn = createMwlInGateway,
  simDb = null,
} = {}) {
  let simDbClient = simDb;

  function getSimDb(config) {
    if (!simDbClient) {
      simDbClient = createSimDbClient({ dbConfig: config.simDb });
    }
    return simDbClient;
  }

  function postLegacyMwl(req, res) {
    const data = req.body || {};
    return res.json({
      PatientName: data.name,
      PatientID: data.id,
      Modality: data.modality,
      StudyDescription: data.study,
    });
  }

  async function getMwl(req, res) {
    try {
      const config = configProvider();
      requireEndpoint(config);
      const data = await fetchMwlFn(config);
      return res.json(data);
    } catch (err) {
      console.error("MWL ERROR:", err.message);
      return sendUpstreamError(res, err, "Gagal mengambil data MWL");
    }
  }

  async function sendSimulatedMwl(req, res) {
    try {
      const config = configProvider();
      requireEndpoint(config);

      const normalized = normalizeMwlPayload(req.body);
      const missingFields = getMissingFields(normalized);

      if (missingFields.length) {
        return res.status(400).json({
          error: `Metadata pasien tidak lengkap: ${missingFields.join(", ")}`,
          metadata: normalized,
        });
      }

      const mwl = await createMwlFn(normalized, config);
      await getSimDb(config).savePatient({
        patientID: getBodyValue(req.body, "patientID"),
        patientName: getBodyValue(req.body, "patientName"),
        birthDate: getBodyValue(req.body, "birthDate"),
        sex: getBodyValue(req.body, "sex"),
        accessionNumber: getBodyValue(req.body, "accessionNumber"),
        procedureDesc: getBodyValue(req.body, "procedureDesc"),
        scheduleDate: getBodyValue(req.body, "scheduleDate"),
        scheduleTime: getBodyValue(req.body, "scheduleTime"),
      });

      if (wantsHtml(req)) {
        return res.send(`
        <h2>MWL berhasil dibuat</h2>
        <p>Patient: ${normalized.patientName}</p>
        <p>Modality: ${normalized.modality}</p>
        <p>AE Title: ${normalized.aet}</p>
        <a href="/dashboard">Kembali</a>
      `);
      }

      return res.json({
        message: "MWL berhasil dibuat",
        metadata: normalized,
        mwl,
      });
    } catch (err) {
      console.error("SIMULASI MWL ERROR:", err.response?.data || err.message);
      return sendUpstreamError(res, err, "Gagal kirim MWL");
    }
  }

  return {
    getMwl,
    postLegacyMwl,
    sendSimulatedMwl,
  };
}

module.exports = {
  ALLOWED_MODALITIES,
  REQUIRED_MWL_FIELDS,
  createWorklistController,
  formatDate,
  formatTime,
  getMissingFields,
  normalizeMwlPayload,
  normalizePatientName,
  validateModality,
};
