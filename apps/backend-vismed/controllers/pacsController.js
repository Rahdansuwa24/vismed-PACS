const fs = require("fs");
const { getConfig, requireEndpoint } = require("../config/env");
const {
  OPTIONAL_VIDEO_METADATA_FIELDS,
  REQUIRED_VIDEO_METADATA_FIELDS,
  forwardVideoToGateway,
} = require("../services/gatewayClient");
const { listStudies } = require("../services/orthancClient");
const { getBodyValue, sendUpstreamError } = require("../utils/requestHelpers");

function getUploadMetadata(body) {
  const metadata = {};
  for (const field of REQUIRED_VIDEO_METADATA_FIELDS) {
    metadata[field] = getBodyValue(body, field);
  }
  return metadata;
}

function getOptionalUploadMetadata(body) {
  const optional = {};
  for (const field of OPTIONAL_VIDEO_METADATA_FIELDS) {
    const value = getBodyValue(body, field);
    if (value) optional[field] = value;
  }
  return optional;
}

/**
 * Create HTTP handlers for Orthanc study listing and endoscopy video upload proxy.
 */
function createPacsController({
  configProvider = getConfig,
  listStudiesFn = listStudies,
  forwardVideoFn = forwardVideoToGateway,
  fsModule = fs,
} = {}) {
  async function getStudies(req, res) {
    try {
      const config = configProvider();
      const studies = await listStudiesFn(config);
      return res.json(studies);
    } catch (err) {
      return sendUpstreamError(res, err, "Gagal mengambil daftar study");
    }
  }

  async function uploadVideo(req, res) {
    const tempPath = req.file?.path;

    try {
      if (!req.file) {
        return res.status(400).json({ error: "No video uploaded" });
      }

      const config = configProvider();
      requireEndpoint(config);

      const metadata = getUploadMetadata(req.body);
      const missingFields = Object.entries(metadata)
        .filter(([, value]) => !value)
        .map(([key]) => key);

      if (missingFields.length) {
        return res.status(400).json({
          error: `Metadata upload tidak lengkap: ${missingFields.join(", ")}`,
          metadata,
        });
      }

      const optionalMetadata = getOptionalUploadMetadata(req.body);
      const result = await forwardVideoFn(
        tempPath,
        metadata,
        optionalMetadata,
        config,
        undefined,
        {
          originalname: req.file.originalname,
          mimetype: req.file.mimetype,
        }
      );
      return res.json(result);
    } catch (err) {
      console.error("Video forwarding failed:", err.message);
      return sendUpstreamError(res, err, "Gagal mengirim video ke gateway");
    } finally {
      if (tempPath && fsModule.existsSync(tempPath)) {
        try {
          fsModule.unlinkSync(tempPath);
        } catch (cleanupErr) {
          console.error("Unable to remove temporary upload:", cleanupErr.message);
        }
      }
    }
  }

  return {
    getStudies,
    uploadVideo,
  };
}

module.exports = {
  createPacsController,
  getOptionalUploadMetadata,
  getUploadMetadata,
};
