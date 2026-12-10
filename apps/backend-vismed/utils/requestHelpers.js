/**
 * Safely read and trim a string field from a request payload.
 */
function getBodyValue(body, key) {
  const value = body?.[key];
  if (
    value === undefined ||
    value === null ||
    value === "null" ||
    value === "undefined"
  ) {
    return "";
  }
  return String(value).trim();
}

/**
 * Forward upstream HTTP error status codes and payloads consistently.
 */
function sendUpstreamError(res, err, fallbackMessage = "Internal server error") {
  const status = err.response?.status || err.statusCode || 500;
  const data = err.response?.data;
  if (data && typeof data === "object") {
    return res.status(status).json(data);
  }
  return res.status(status).json({
    error: data || err.message || fallbackMessage,
  });
}

module.exports = {
  getBodyValue,
  sendUpstreamError,
};
