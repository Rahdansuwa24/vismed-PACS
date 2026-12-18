const express = require("express");
const axios = require("axios");
const { getConfig, requireEndpoint } = require("../config/env");
const { isUid } = require("./dicomweb");
const { hasUniqueStudy } = require("../services/integrations/orthancClient");

const ORTHANC_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{8}){4}$/i;

async function listPatientStudies(user, config = getConfig(), http = axios) {
  const common = { auth: config.orthancAuth, timeout: 10000, maxRedirects: 0 };
  const { data } = await http.post(`${config.orthancUrl}/tools/find`, {
    Level: "Study", Expand: true, Limit: 200,
    Query: { PatientID: user.patient_id },
  }, common);
  const candidates = data.filter((study) => study.PatientMainDicomTags?.PatientID === user.patient_id &&
    ORTHANC_ID.test(study.ID) && isUid(study.MainDicomTags?.StudyInstanceUID));
  const result = [];
  for (const study of candidates) {
    const { data: shared } = await http.get(`${config.orthancUrl}/studies/${study.ID}/shared-tags?simplify`, common);
    if (shared.PatientID !== user.patient_id ||
        (shared.IssuerOfPatientID || "").trim() !== user.patient_issuer) continue;
    if (!user.patient_issuer && !Object.hasOwn(shared, "IssuerOfPatientID")) {
      // An absent shared tag can also mean the instances carry different issuers.
      const { data: instanceTags } = await http.get(
        `${config.orthancUrl}/studies/${study.ID}/instances-tags?simplify`,
        { ...common, maxContentLength: 32 * 1024 * 1024 });
      const records = Object.values(instanceTags || {});
      if (!records.length || records.some((item) => item.PatientID !== user.patient_id ||
          (item.IssuerOfPatientID || "").trim())) continue;
    }
    const tags = study.MainDicomTags;
    result.push({
      orthancId: study.ID, studyInstanceUID: tags.StudyInstanceUID,
      date: tags.StudyDate || "", description: tags.StudyDescription || "",
    });
  }
  return result;
}

async function readSr(study, config = getConfig()) {
  const token = process.env.VISMED_SR_SERVICE_TOKEN;
  if (!token) return { status: "unavailable", reports: [] };
  const endpoint = new URL(requireEndpoint(config));
  const response = await axios.post(`${endpoint.origin}/internal/sr-summary`, {
    orthancId: study.orthancId, studyInstanceUID: study.studyInstanceUID,
  }, { timeout: 30000, maxRedirects: 0, headers: { "X-Vismed-SR-Token": token } });
  return response.data;
}

function createPatientPortalRouter({ auth, findStudies = listPatientStudies, loadSr = readSr, verifyStudy = hasUniqueStudy,
  viewerEnabled = process.env.VISMED_PATIENT_OHIF_ENABLED === "true" }) {
  const router = express.Router();
  const authorize = auth.requireRole("PATIENT");
  const handle = (handler) => async (req, res) => {
    try {
      await handler(req, res);
    } catch {
      res.status(502).json({ error: "Pemeriksaan belum dapat dimuat" });
    }
  };
  const selected = async (req, res) => {
    if (!isUid(req.params.uid)) { res.sendStatus(400); return null; }
    const study = (await findStudies(req.user)).find((entry) => entry.studyInstanceUID === req.params.uid);
    if (!study || !await verifyStudy(study.studyInstanceUID, study.orthancId, req.user.patient_id)) {
      res.sendStatus(403);
      return null;
    }
    return study;
  };
  router.get("/patient-view", authorize, handle(async (req, res) => {
    if (req.query.patientID !== undefined && req.query.patientID !== req.user.patient_id) return res.sendStatus(403);
    const studies = (await findStudies(req.user)).map(({ studyInstanceUID, date, description }) =>
      ({ studyInstanceUID, date, description }));
    return res.json({ patientID: req.user.patient_id, viewerEnabled, studies });
  }));
  router.get("/patient-view/studies/:uid/sr", authorize, handle(async (req, res) => {
    const study = await selected(req, res);
    if (!study) return;
    try {
      res.json(await loadSr(study));
    } catch {
      res.status(502).json({ status: "unavailable", reports: [] });
    }
  }));
  router.post("/patient-view/studies/:uid/viewer", authorize, auth.sameOrigin, handle(async (req, res) => {
    if (!viewerEnabled) return res.status(503).json({ error: "Build OHIF pasien belum diaktifkan" });
    const study = await selected(req, res);
    if (!study) return;
    const expiresAt = auth.setViewer(res, req.user, study.studyInstanceUID, study.orthancId);
    return res.json({
      url: `/ohif-patient/viewer?StudyInstanceUIDs=${encodeURIComponent(study.studyInstanceUID)}`, expiresAt,
    });
  }));
  return router;
}

module.exports = { createPatientPortalRouter, listPatientStudies };
