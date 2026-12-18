const os = require("os");
const path = require("path");

const DEFAULT_MAX_VIDEO_UPLOAD_BYTES = 500 * 1024 * 1024;
const DEFAULT_ECG_HEARTBEAT_TIMEOUT_MS = 25000;

function trimTrailingSlash(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

function getAiChatConfig(env = process.env) {
  const timeout = Number(env.AI_CHAT_TIMEOUT_MS);
  return {
    baseUrl: trimTrailingSlash(env.AI_CHAT_BASE_URL),
    apiKey: (env.AI_CHAT_API_KEY || "").trim(),
    model: (env.AI_CHAT_MODEL || "").trim(),
    fallbackModel: (env.AI_CHAT_FALLBACK_MODEL || "").trim(),
    timeout: Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 2147483647 ? timeout : 120000,
  };
}

function getConfig(env = process.env) {
  const parsedMaxBytes = Number(env.MAX_VIDEO_UPLOAD_BYTES);
  const parsedHeartbeatTimeout = Number(env.ECG_HEARTBEAT_TIMEOUT_MS);

  return {
    port: String(env.PORT || "3000"),
    requestBodyLimit: env.REQUEST_BODY_LIMIT || "50mb",
    endpoint: trimTrailingSlash(env.ENDPOINT || env.endpoint),
    pacsUrl: trimTrailingSlash(env.PACS_URL),
    orthancUrl: trimTrailingSlash(env.ORTHANC_URL || "http://127.0.0.1:8042"),
    orthancAuth: {
      username: env.ORTHANC_USERNAME || "",
      password: env.ORTHANC_PASSWORD || "",
    },
    dicomAnalysisUrl: String(
      env.DICOM_ANALYSIS_URL || "http://127.0.0.1:4000/api/decode-dicom/study-analysis"
    ).trim(),
    vismedAiUrl: String(
      env.VISMED_AI_URL || "http://127.0.0.1:3000/ai/dicom-analysis"
    ).trim(),
    uploadTempDir: env.UPLOAD_TEMP_DIR || path.join(os.tmpdir(), "vismed-pacs-uploads"),
    maxVideoUploadBytes:
      Number.isFinite(parsedMaxBytes) && parsedMaxBytes > 0
        ? parsedMaxBytes
        : DEFAULT_MAX_VIDEO_UPLOAD_BYTES,
    ecgLogFilePath:
      env.ECG_LOG_FILE_PATH || path.join(__dirname, "../tmp/ecg-logs.json"),
    ecgHeartbeatTimeoutMs:
      Number.isFinite(parsedHeartbeatTimeout) && parsedHeartbeatTimeout > 0
        ? parsedHeartbeatTimeout
        : DEFAULT_ECG_HEARTBEAT_TIMEOUT_MS,
    simDb: {
      host: env.SIM_DB_HOST || "localhost",
      user: env.SIM_DB_USER || "root",
      password: env.SIM_DB_PASSWORD || "",
      database: env.SIM_DB_NAME || "ris_simulasi",
    },
  };
}

function validateConfig(config = getConfig()) {
  const warnings = [];
  if (!config.endpoint) {
    warnings.push("ENDPOINT belum dikonfigurasi");
  }
  if (!config.pacsUrl) {
    warnings.push("PACS_URL belum dikonfigurasi");
  }
  return {
    valid: warnings.length === 0,
    warnings,
  };
}

function createConfigError(message, statusCode = 500) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function requireEndpoint(config = getConfig()) {
  if (!config.endpoint) {
    throw createConfigError("ENDPOINT belum dikonfigurasi", 500);
  }
  return config.endpoint;
}

function requirePacsUrl(config = getConfig()) {
  if (!config.pacsUrl) {
    throw createConfigError("PACS_URL belum dikonfigurasi", 500);
  }
  return config.pacsUrl;
}

module.exports = {
  trimTrailingSlash,
  DEFAULT_ECG_HEARTBEAT_TIMEOUT_MS,
  DEFAULT_MAX_VIDEO_UPLOAD_BYTES,
  getAiChatConfig,
  getConfig,
  requireEndpoint,
  requirePacsUrl,
  validateConfig,
};
