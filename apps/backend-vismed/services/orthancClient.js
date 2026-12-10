const axios = require("axios");
const { getConfig, requirePacsUrl } = require("../config/env");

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

module.exports = {
  findStudiesByPatientId,
  listStudies,
};
