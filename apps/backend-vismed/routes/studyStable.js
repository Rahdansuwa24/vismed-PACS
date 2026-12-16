const express = require("express");
const { createHash, timingSafeEqual } = require("node:crypto");

const digest = (value) => createHash("sha256").update(value).digest();
const DICOM_UID = /^(?:[01]\.(?:[0-9]|[1-3][0-9])|2\.(?:0|[1-9]\d*))(?:\.(?:0|[1-9]\d*))*$/;

function createStudyStableRouter({ events, token } = {}) {
  const router = express.Router();
  router.post("/study-stable", async (req, res) => {
    if (!events || !token) return res.sendStatus(404);
    if (!timingSafeEqual(digest(token), digest(req.get("X-Vismed-Study-Token") || ""))) {
      return res.sendStatus(401);
    }
    const { studyId, studyInstanceUid, accessionNumber } = req.body || {};
    if (typeof studyId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{8}){4}$/i.test(studyId) ||
        typeof studyInstanceUid !== "string" || studyInstanceUid.length > 64 || !DICOM_UID.test(studyInstanceUid) ||
        (accessionNumber != null && (typeof accessionNumber !== "string" || accessionNumber.length > 64))) {
      return res.status(400).json({ error: "Identitas studi tidak valid" });
    }
    try {
      await events.enqueue({ studyId, studyInstanceUid, accessionNumber: accessionNumber?.trim() });
      return res.sendStatus(202);
    } catch {
      return res.status(503).json({ error: "Antrean penyelesaian studi belum tersedia" });
    }
  });
  return router;
}

module.exports = { createStudyStableRouter };
