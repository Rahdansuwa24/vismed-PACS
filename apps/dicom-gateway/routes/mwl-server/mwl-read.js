const express = require("express");
const fs = require("fs/promises");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const { resolveWorklistDir } = require("./worklist-dir");

const execFileAsync = promisify(execFile);

function getValue(data, tag) {
  return data[tag]?.Value?.[0] ?? null;
}

function getSpsValue(data, tag) {
  return data["00400100"]?.Value?.[0]?.[tag]?.Value?.[0] ?? null;
}

function formatPersonName(value) {
  if (!value) return null;
  const name = typeof value === "object" ? value.Alphabetic : value;
  return typeof name === "string" ? name.replace(/\^/g, " ") : name;
}

function formatDate(value) {
  if (typeof value !== "string" || !/^\d{8}$/.test(value)) return null;
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
}

function formatTime(value) {
  if (typeof value !== "string" || !/^\d{4,6}/.test(value)) return null;
  return `${value.slice(0, 2)}:${value.slice(2, 4)}`;
}

function createMwlReadRouter({
  env = process.env,
  executeFile = (command, args, options) => execFileAsync(command, args, options),
} = {}) {
  const router = express.Router();

  router.get("/mwl-get", async (req, res) => {
    const worklistDir = resolveWorklistDir(env);
    const dcm2jsonPath = env.DCM2JSON_PATH || "dcm2json";

    try {
      await fs.mkdir(worklistDir, { recursive: true });
      const files = await fs.readdir(worklistDir);
      const worklistFiles = files.filter((file) => file.endsWith(".wl"));
      const results = [];

      for (const file of worklistFiles) {
        const filePath = path.join(worklistDir, file);
        const { stdout } = await executeFile(dcm2jsonPath, [filePath], {
          encoding: "utf8",
          timeout: Number(env.MWL_TOOL_TIMEOUT_MS) || 30000,
          maxBuffer: 5 * 1024 * 1024,
        });
        const data = JSON.parse(stdout);

        results.push({
          id: getValue(data, "00100020"),
          name: formatPersonName(getValue(data, "00100010")),
          modality: getSpsValue(data, "00080060"),
          bodypart: getSpsValue(data, "00400007"),
          date: formatDate(getSpsValue(data, "00400002")),
          time: formatTime(getSpsValue(data, "00400003")),
          accessionNumber: getValue(data, "00080050"),
          studyInstanceUid: getValue(data, "0020000D"),
          sex: getValue(data, "00100040"),
          dob: formatDate(getValue(data, "00100030")),
          aet: getSpsValue(data, "00400001"),
          radiologist: formatPersonName(getSpsValue(data, "00400006")),
          room: getSpsValue(data, "00400010"),
          spsId: getSpsValue(data, "00400009"),
        });
      }

      return res.json(results);
    } catch (error) {
      console.error("MWL read failed:", error.message);
      return res.status(500).json({
        error: "Gagal membaca worklist DICOM",
        detail: error.message,
      });
    }
  });

  return router;
}

const router = createMwlReadRouter();
module.exports = router;
module.exports.createMwlReadRouter = createMwlReadRouter;
