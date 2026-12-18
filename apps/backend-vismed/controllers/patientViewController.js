const { getConfig } = require("../config/env");
const { requestStudyAnalysis } = require("../services/integrations/gatewayClient");
const { findStudiesByPatientId } = require("../services/integrations/orthancClient");
const { sendUpstreamError } = require("../utils/requestHelpers");

/**
 * Create HTTP handlers for patient examination portal lookup.
 */
function createPatientViewController({
  configProvider = getConfig,
  findStudiesFn = findStudiesByPatientId,
  requestAnalysisFn = requestStudyAnalysis,
} = {}) {
  async function getPatientView(req, res) {
    const patientID = String(req.query.patientID || "").trim();
    if (!patientID) {
      return res.status(400).json({ error: "patientID is required" });
    }

    try {
      const config = configProvider();
      const studies = await findStudiesFn(patientID, config);

      if (!studies || studies.length === 0) {
        return res.status(404).json({
          error: `Pasien dengan ID ${patientID} tidak ditemukan di PACS/Orthanc`,
        });
      }

      studies.sort((a, b) => {
        const dateA =
          (a.MainDicomTags?.StudyDate || "") + (a.MainDicomTags?.StudyTime || "");
        const dateB =
          (b.MainDicomTags?.StudyDate || "") + (b.MainDicomTags?.StudyTime || "");
        return dateB.localeCompare(dateA);
      });

      const latestStudy = studies[0];
      const studyID = latestStudy.ID;

      try {
        const analysis = await requestAnalysisFn(studyID, config);
        return res.json({
          study: latestStudy,
          analysis,
        });
      } catch (analysisErr) {
        console.error(
          "[PACS patient-view] Study analysis failed, falling back to raw metadata:",
          analysisErr.message
        );
        return res.json({
          study: latestStudy,
          analysis: {
            decodedStudy: {
              studyMetadata: latestStudy.MainDicomTags || {},
              instances: [],
            },
            onnxResult: null,
            aiResponse: null,
            error: `Gagal memproses detail citra (Decode server error: ${analysisErr.message})`,
          },
        });
      }
    } catch (err) {
      console.error("[PACS patient-view] Error:", err.message);
      return sendUpstreamError(res, err, "Gagal mengambil data pasien");
    }
  }

  return {
    getPatientView,
  };
}

module.exports = {
  createPatientViewController,
};
