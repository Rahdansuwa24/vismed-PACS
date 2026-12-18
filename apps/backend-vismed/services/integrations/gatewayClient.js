const fs = require("fs");
const axios = require("axios");
const FormData = require("form-data");
const { getConfig, requireEndpoint } = require("../../config/env");

const REQUIRED_VIDEO_METADATA_FIELDS = [
  "patientID",
  "name",
  "modality",
  "bodypart",
  "date",
  "time",
];
const OPTIONAL_VIDEO_METADATA_FIELDS = [
  "accessionNumber",
  "patientDOB",
  "patientSex",
  "seriesDescription",
];

/**
 * Forward a validated video file and DICOM metadata to the dicom-gateway service.
 */
async function forwardVideoToGateway(
  filePath,
  metadata,
  optionalMetadata = {},
  config = getConfig(),
  httpClient = axios,
  fileMeta = {}
) {
  const endpoint = requireEndpoint(config);
  const form = new FormData();

  form.append("video", fs.createReadStream(filePath), {
    filename: fileMeta.originalname || "video.mp4",
    contentType: fileMeta.mimetype || "video/mp4",
  });
  for (const field of REQUIRED_VIDEO_METADATA_FIELDS) {
    form.append(field, metadata[field]);
  }
  for (const field of OPTIONAL_VIDEO_METADATA_FIELDS) {
    if (optionalMetadata[field]) {
      form.append(field, optionalMetadata[field]);
    }
  }

  const response = await httpClient.post(`${endpoint}/upload-video`, form, {
    headers: form.getHeaders(),
    maxContentLength: Infinity,
    maxBodyLength: Infinity,
  });

  return response.data;
}

/**
 * Fetch active Modality Worklist items from dicom-gateway.
 */
async function fetchMwlFromGateway(config = getConfig(), httpClient = axios) {
  const endpoint = requireEndpoint(config);
  const response = await httpClient.get(`${endpoint}/mwl-get`);
  return response.data;
}

/**
 * Send normalized MWL payload to dicom-gateway to generate a .wl entry.
 */
async function createMwlInGateway(payload, config = getConfig(), httpClient = axios) {
  const endpoint = requireEndpoint(config);
  const response = await httpClient.post(`${endpoint}/mwl-post`, payload, {
    headers: { "Content-Type": "application/json" },
    timeout: 90000,
  });
  return response.data;
}

async function deleteMwlInGateway(accessionNumber, config = getConfig(), httpClient = axios) {
  const response = await httpClient.delete(`${requireEndpoint(config)}/mwl-file`, {
    params: { accessionNumber },
    timeout: 90000,
  });
  return response.data;
}

async function runMwlHousekeeping(config = getConfig(), httpClient = axios) {
  const response = await httpClient.post(`${requireEndpoint(config)}/mwl-housekeeping`, {}, { timeout: 120000 });
  return response.data;
}

/**
 * Request decoded study imagery and AI analysis from dicom-gateway for a study.
 */
async function requestStudyAnalysis(studyID, config = getConfig(), httpClient = axios) {
  const response = await httpClient.post(
    config.dicomAnalysisUrl,
    {
      orthancStudyId: studyID,
      aiUrl: config.vismedAiUrl,
      skipDicomContext: true,
      returnDecodedStudy: true,
    },
    {
      timeout: 90000,
    }
  );
  return response.data;
}

module.exports = {
  OPTIONAL_VIDEO_METADATA_FIELDS,
  REQUIRED_VIDEO_METADATA_FIELDS,
  createMwlInGateway,
  deleteMwlInGateway,
  runMwlHousekeeping,
  fetchMwlFromGateway,
  forwardVideoToGateway,
  requestStudyAnalysis,
};
