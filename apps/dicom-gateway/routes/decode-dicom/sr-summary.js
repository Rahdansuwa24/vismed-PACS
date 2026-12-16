const express = require("express");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createHash, timingSafeEqual } = require("node:crypto");

const ID = /^[a-f0-9]{8}(?:-[a-f0-9]{8}){4}$/i;
const UID = /^(0|[1-9]\d*)(\.(0|[1-9]\d*))+$/;
const digest = (value) => createHash("sha256").update(value).digest();

function runParser(study, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(env.DECODE_DICOM_PYTHON || env.PYTHON_BIN || "python",
      [path.join(__dirname, "sr_summary.py")], { env, stdio: ["pipe", "pipe", "ignore"], timeout: 27000 });
    const chunks = [];
    let size = 0;
    child.stdout.on("data", (chunk) => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) child.kill();
      else chunks.push(chunk);
    });
    child.on("error", reject);
    child.stdin.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0 || size > 2 * 1024 * 1024) return reject(new Error("SR parser failed"));
      try { return resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
      catch (error) { return reject(error); }
    });
    child.stdin.end(JSON.stringify(study));
  });
}

function createSrSummaryRouter({ env = process.env, parse = (study) => runParser(study, env) } = {}) {
  const router = express.Router();
  let active = 0;
  router.post("/sr-summary", async (req, res) => {
    const token = env.VISMED_SR_SERVICE_TOKEN;
    if (!token || !timingSafeEqual(digest(token), digest(req.get("X-Vismed-SR-Token") || ""))) {
      return res.sendStatus(401);
    }
    const { orthancId, studyInstanceUID } = req.body || {};
    if (typeof orthancId !== "string" || !ID.test(orthancId) ||
        typeof studyInstanceUID !== "string" || studyInstanceUID.length > 64 || !UID.test(studyInstanceUID)) {
      return res.sendStatus(400);
    }
    if (active >= 2) return res.sendStatus(503);
    active += 1;
    try {
      return res.json(await parse({ orthancId, studyInstanceUID }));
    } catch {
      return res.status(502).json({ status: "unavailable", reports: [] });
    } finally {
      active -= 1;
    }
  });
  return router;
}

module.exports = { createSrSummaryRouter };
