const { createEcgLogStore } = require("../services/ecgLogStore");

/**
 * Create HTTP handlers for ECG Forwarder heartbeat and log persistence.
 */
function createEcgForwarderController({ store = createEcgLogStore() } = {}) {
  function postHeartbeat(req, res) {
    store.updateHeartbeat({
      watchDir: req.body?.watchDir,
      orthancUrl: req.body?.orthancUrl,
    });
    return res.json({ status: "ok" });
  }

  function getStatus(req, res) {
    return res.json(store.getStatus());
  }

  async function postLog(req, res) {
    try {
      const log = await store.appendLog(req.body || {});
      return res.json({ status: "ok", log });
    } catch (err) {
      console.error("Error writing ECG log:", err.message);
      return res.status(500).json({ error: err.message });
    }
  }

  async function getLogs(req, res) {
    try {
      const logs = await store.readLogs();
      return res.json(logs);
    } catch (err) {
      console.error("Error reading ECG logs:", err.message);
      return res.status(500).json({ error: err.message });
    }
  }

  return {
    getLogs,
    getStatus,
    postHeartbeat,
    postLog,
  };
}

module.exports = {
  createEcgForwarderController,
};
