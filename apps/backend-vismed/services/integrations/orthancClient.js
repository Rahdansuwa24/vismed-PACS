const axios = require("axios");
const { getConfig, requirePacsUrl } = require("../../config/env");

/**
 * List study IDs from the configured Orthanc PACS endpoint.
 */
async function listStudies(config = getConfig(), httpClient = axios) {
  const pacsUrl = requirePacsUrl(config);
  const response = await httpClient.get(`${pacsUrl}/studies`, {
    auth: config.orthancAuth,
  });
  return response.data;
}

/**
 * Find expanded Orthanc studies matching a PatientID.
 */
async function findStudiesByPatientId(patientID, config = getConfig(), httpClient = axios) {
  const response = await httpClient.post(
    `${config.orthancUrl}/tools/find`,
    {
      Level: "Study",
      Query: { PatientID: patientID },
      Expand: true,
    },
    {
      auth: config.orthancAuth,
    }
  );
  return response.data;
}

async function hasUniqueStudy(uid, orthancId, patientId, config = getConfig(), httpClient = axios) {
  const { data } = await httpClient.post(`${config.orthancUrl}/tools/find`, {
    Level: "Study", Expand: true, Limit: 2, Query: { StudyInstanceUID: uid },
  }, { auth: config.orthancAuth, timeout: 10000, maxRedirects: 0 });
  return Array.isArray(data) && data.length === 1 && data[0].ID === orthancId &&
    data[0].MainDicomTags?.StudyInstanceUID === uid && data[0].PatientMainDicomTags?.PatientID === patientId;
}

module.exports = {
  findStudiesByPatientId,
  hasUniqueStudy,
  listStudies,
};
