const fs = require("fs");
const path = require("path");
const { getConfig } = require("../config/env");

const MAX_ECG_LOGS = 200;

/**
 * Manage ECG Forwarder heartbeat state and persisted JSON log entries.
 */
function createEcgLogStore({
  logFilePath = getConfig().ecgLogFilePath,
  heartbeatTimeoutMs = getConfig().ecgHeartbeatTimeoutMs,
  now = () => Date.now(),
  fsPromises = fs.promises,
} = {}) {
  let lastHeartbeat = null;
  const ecgConfig = {
    watchDir: "",
    orthancUrl: "",
  };

  function updateHeartbeat({ watchDir, orthancUrl } = {}) {
    lastHeartbeat = now();
    if (watchDir) ecgConfig.watchDir = String(watchDir);
    if (orthancUrl) ecgConfig.orthancUrl = String(orthancUrl);
  }

  function getStatus() {
    const isOnline = Boolean(
      lastHeartbeat && now() - lastHeartbeat < heartbeatTimeoutMs
    );
    return {
      status: isOnline ? "active" : "offline",
      lastHeartbeat,
      config: { ...ecgConfig },
    };
  }

  async function readLogs() {
    try {
      const content = await fsPromises.readFile(logFilePath, "utf8");
      const parsed = JSON.parse(content);
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      if (err.code === "ENOENT") {
        return [];
      }
      throw new Error(`Gagal membaca log ECG: ${err.message}`);
    }
  }

  async function appendLog(payload = {}) {
    const timestamp = payload.timestamp || new Date(now()).toISOString();
    const newLog = {
      id: `${now()}_${Math.random().toString(36).slice(2, 11)}`,
      timestamp,
      level: payload.level || "INFO",
      filename: payload.filename || "-",
      nomor_pelayanan: payload.nomor_pelayanan || "-",
      status: payload.status || "info",
      message: payload.message || "",
    };

    const existingLogs = await readLogs();
    const updatedLogs = [newLog, ...existingLogs].slice(0, MAX_ECG_LOGS);

    await fsPromises.mkdir(path.dirname(logFilePath), { recursive: true });
    await fsPromises.writeFile(
      logFilePath,
      JSON.stringify(updatedLogs, null, 2),
      "utf8"
    );

    return newLog;
  }

  return {
    appendLog,
    getStatus,
    readLogs,
    updateHeartbeat,
  };
}

module.exports = {
  MAX_ECG_LOGS,
  createEcgLogStore,
};
