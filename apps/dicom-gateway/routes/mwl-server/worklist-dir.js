const path = require("path");

const DEFAULT_WORKLIST_DIR = path.resolve(__dirname, "../../../../data/worklists");

/**
 * Resolve the MWL directory from environment or fall back to the repo-local
 * data/worklists path instead of the standalone system Orthanc directory.
 */
function resolveWorklistDir(env = process.env) {
  const configured = String(env.WORKLIST_DIR || "").trim();
  return configured ? path.resolve(configured) : DEFAULT_WORKLIST_DIR;
}

module.exports = {
  DEFAULT_WORKLIST_DIR,
  resolveWorklistDir,
};
