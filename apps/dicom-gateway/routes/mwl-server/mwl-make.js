const express = require("express");
const fs = require("fs");
const { randomUUID } = require("node:crypto");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { resolveWorklistDir } = require("./worklist-dir");
const { examineAccession, readDataset } = require("./worklist-files");

function cleanDicomValue(value) {
  return String(value ?? "")
    .replace(/[\r\n]/g, " ")
    .replace(/[\[\]]/g, " ")
    .trim();
}

function formatDate(value, fieldName) {
  const date = String(value || "").replaceAll("-", "");
  const iso = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
  const parsed = new Date(iso);
  if (!/^\d{8}$/.test(date) || !Number.isFinite(+parsed) || !parsed.toISOString().startsWith(iso)) {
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

function createMwlMakeRouter({ runCommand = spawnSync, readCommand = runCommand, env = process.env, now = Date.now } = {}) {
  const router = express.Router();

  router.post("/mwl-post", (req, res) => {
    const data = req.body || {};
    const worklistDir = resolveWorklistDir(env);
    const tempRoot = env.MWL_TEMP_DIR || os.tmpdir();
    const dump2dcmPath = env.DUMP2DCM_PATH || "dump2dcm";
    const accession = cleanDicomValue(data.accessionNumber);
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
      const files = examineAccession(worklistDir, accession, env, readCommand);
      const uid = files.existingUid || data.studyInstanceUid ||
        `2.25.${BigInt(`0x${randomUUID().replaceAll("-", "")}`)}`;
      if (typeof uid !== "string" || uid.length > 64 ||
          !/^(?:[01]\.(?:[0-9]|[1-3][0-9])|2\.(?:0|[1-9]\d*))(?:\.(?:0|[1-9]\d*))*$/.test(uid)) {
        return res.status(400).json({ error: "StudyInstanceUID tidak valid" });
      }
      fs.mkdirSync(tempRoot, { recursive: true });
      tempDirectory = fs.mkdtempSync(path.join(tempRoot, "vismed-mwl-"));
      const txtPath = path.join(tempDirectory, "worklist.txt");
      temporaryWorklistPath = path.join(worklistDir, randomUUID() + ".tmp");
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
(0020,000D) UI [${uid}]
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
    (0040,0009) SH [SPS${uid.replaceAll(".", "").slice(-13)}]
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

      fs.renameSync(temporaryWorklistPath, files.canonical);
      temporaryWorklistPath = null;
      if (files.matchedLegacy) fs.rmSync(files.matchedLegacy, { force: true });
      return res.json({ status: "OK", file: files.canonical, studyInstanceUid: uid });
    } catch (error) {
      console.error("MWL creation failed:", error.message);
      return res.status(error.statusCode || 500).json({
        error: error.statusCode ? error.message : "Gagal membuat MWL",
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

  router.delete("/mwl-file", (req, res) => {
    const accession = cleanDicomValue(req.query.accessionNumber);
    if (!accession) return res.status(400).json({ error: "Accession Number wajib diisi" });
    try {
      const { matchedCanonical, matchedLegacy } = examineAccession(resolveWorklistDir(env), accession, env, readCommand);
      for (const file of [matchedLegacy, matchedCanonical]) {
        if (file) fs.rmSync(file, { force: true });
      }
      return res.json({ status: "OK" });
    } catch (error) {
      return res.status(error.statusCode || 500).json({ error: error.message });
    }
  });

  router.post("/mwl-housekeeping", (req, res) => {
    // Use the end of the local scheduled day, with a 48-hour grace period.
    const cutoff = now() - 48 * 60 * 60 * 1000;
    const directory = resolveWorklistDir(env);
    let removed = 0;
    let failed = 0;
    try {
      fs.mkdirSync(directory, { recursive: true });
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith(".wl")) continue;
        const file = path.join(directory, entry.name);
        try {
          const data = readDataset(file, env, readCommand);
          const date = formatDate(data["00400100"]?.Value?.[0]?.["00400002"]?.Value?.[0], "scheduleDate");
          const endOfDay = Date.parse(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}T23:59:59.999+07:00`);
          if (endOfDay < cutoff) {
            fs.unlinkSync(file);
            removed += 1;
          }
        } catch {
          failed += 1;
        }
      }
      return res.status(failed ? 502 : 200).json({ removed, failed });
    } catch {
      return res.status(500).json({ error: "Housekeeping MWL gagal", removed, failed });
    }
  });

  return router;
}

const router = createMwlMakeRouter();
module.exports = router;
module.exports.createMwlMakeRouter = createMwlMakeRouter;
