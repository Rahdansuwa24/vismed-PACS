const express = require("express");
const fs = require("fs");
const { randomUUID } = require("node:crypto");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { resolveWorklistDir } = require("./worklist-dir");

function cleanDicomValue(value) {
  return String(value ?? "")
    .replace(/[\r\n]/g, " ")
    .replace(/[\[\]]/g, " ")
    .trim();
}

function safeFileSegment(value) {
  return String(value ?? "").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 64);
}

function formatDate(value, fieldName) {
  const date = String(value || "").replaceAll("-", "");
  if (!/^\d{8}$/.test(date)) {
    const error = new Error(`${fieldName} harus berformat YYYYMMDD atau YYYY-MM-DD`);
    error.statusCode = 400;
    throw error;
  }
  return date;
}

function formatTime(value) {
  let time = String(value || "").replaceAll(":", "");
  if (/^\d{4}$/.test(time)) time += "00";
  if (
    !/^\d{6}$/.test(time) ||
    Number(time.slice(0, 2)) > 23 ||
    Number(time.slice(2, 4)) > 59 ||
    Number(time.slice(4, 6)) > 59
  ) {
    const error = new Error("scheduleTime harus berformat HHMMSS atau HH:MM");
    error.statusCode = 400;
    throw error;
  }
  return time;
}

function formatName(value) {
  return cleanDicomValue(value).replace(/\s+/g, "^");
}

function createMwlMakeRouter({ runCommand = spawnSync, env = process.env } = {}) {
  const router = express.Router();

  router.post("/mwl-post", (req, res) => {
    const data = req.body || {};
    const worklistDir = resolveWorklistDir(env);
    const tempRoot = env.MWL_TEMP_DIR || os.tmpdir();
    const dump2dcmPath = env.DUMP2DCM_PATH || "dump2dcm";
    const accession = cleanDicomValue(data.accessionNumber);
    const fileName = `mwl-${safeFileSegment(accession) || `generated-${Date.now()}`}`;
    let tempDirectory;
    let temporaryWorklistPath;

    try {
      const missingFields = [
        "patientID",
        "patientName",
        "birthDate",
        "accessionNumber",
        "scheduleDate",
        "scheduleTime",
      ].filter((field) => !cleanDicomValue(data[field]));
      if (missingFields.length) {
        return res.status(400).json({
          error: `Metadata wajib belum lengkap: ${missingFields.join(", ")}`,
        });
      }

      fs.mkdirSync(worklistDir, { recursive: true });
      fs.mkdirSync(tempRoot, { recursive: true });
      tempDirectory = fs.mkdtempSync(path.join(tempRoot, "vismed-mwl-"));
      const txtPath = path.join(tempDirectory, `${fileName}.txt`);
      temporaryWorklistPath = path.join(worklistDir, randomUUID() + ".tmp");
      const outputWorklistPath = path.join(worklistDir, `${fileName}.wl`);
      const patientName = formatName(data.patientName);
      const radiologist = formatName(data.radiologist || "DOC^TEST");
      const room = cleanDicomValue(data.room || "ROOM1");
      const modality = cleanDicomValue(data.modality || "CT").toUpperCase();
      const procedure = cleanDicomValue(data.procedureDesc || "CT SCAN");

      const content = `
(0008,0016) UI [1.2.840.10008.5.1.4.31]
(0008,0052) CS [WORKLIST]
(0008,0060) CS [${modality}]
(0008,0050) SH [${accession}]
(0010,0010) PN [${patientName}]
(0010,0020) LO [${cleanDicomValue(data.patientID)}]
(0010,0030) DA [${formatDate(data.birthDate, "birthDate")}]
(0010,0040) CS [${cleanDicomValue(data.sex || "M")}]
(0032,1060) LO [${procedure}]
(0040,0100) SQ
  (fffe,e000)
    (0008,0060) CS [${modality}]
    (0040,0001) AE [${cleanDicomValue(data.aet || "MODALITY1")}]
    (0040,0002) DA [${formatDate(data.scheduleDate, "scheduleDate")}]
    (0040,0003) TM [${formatTime(data.scheduleTime)}]
    (0040,0006) PN [${radiologist}]
    (0040,0010) LO [${room}]
    (0040,0007) LO [${procedure}]
    (0040,0009) SH [SPS${Date.now()}]
  (fffe,e00d)
(fffe,e0dd)
`;

      fs.writeFileSync(txtPath, content, { encoding: "utf8", flag: "wx" });
      const result = runCommand(dump2dcmPath, ["-g", txtPath, temporaryWorklistPath], {
        encoding: "utf8",
        timeout: Number(env.MWL_TOOL_TIMEOUT_MS) || 30000,
        maxBuffer: 5 * 1024 * 1024,
      });

      if (result.error || result.status !== 0 || !fs.existsSync(temporaryWorklistPath)) {
        const detail = result.error?.message || result.stderr?.trim();
        return res.status(500).json({
          error: "Gagal mengonversi metadata MWL ke DICOM",
          detail: detail || "dump2dcm tidak menghasilkan file .wl",
        });
      }

      fs.renameSync(temporaryWorklistPath, outputWorklistPath);
      temporaryWorklistPath = null;
      return res.json({ status: "OK", file: outputWorklistPath });
    } catch (error) {
      console.error("MWL creation failed:", error.message);
      return res.status(error.statusCode || 500).json({
        error: error.statusCode === 400 ? error.message : "Gagal membuat MWL",
        detail: error.message,
      });
    } finally {
      if (temporaryWorklistPath) {
        try {
          fs.rmSync(temporaryWorklistPath, { force: true });
        } catch (error) {
          console.error("Unable to remove incomplete MWL:", error.message);
        }
      }
      if (tempDirectory) {
        try {
          fs.rmSync(tempDirectory, { recursive: true, force: true });
        } catch (error) {
          console.error("Unable to remove temporary MWL files:", error.message);
        }
      }
    }
  });

  return router;
}

const router = createMwlMakeRouter();
module.exports = router;
module.exports.createMwlMakeRouter = createMwlMakeRouter;
