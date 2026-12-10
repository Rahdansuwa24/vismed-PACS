const assert = require("node:assert/strict");
const test = require("node:test");
const {
  getConfig,
  requireEndpoint,
  requirePacsUrl,
  validateConfig,
} = require("../config/env");

test("getConfig normalizes URLs, supports lowercase endpoint fallback, and applies defaults", () => {
  const config = getConfig({
    endpoint: "http://127.0.0.1:4000/api/",
    PACS_URL: "http://127.0.0.1:8042/",
    MAX_VIDEO_UPLOAD_BYTES: "1024",
  });

  assert.equal(config.endpoint, "http://127.0.0.1:4000/api");
  assert.equal(config.pacsUrl, "http://127.0.0.1:8042");
  assert.equal(config.orthancUrl, "http://127.0.0.1:8042");
  assert.equal(config.maxVideoUploadBytes, 1024);
  assert.equal(validateConfig(config).valid, true);
});

test("requireEndpoint and requirePacsUrl throw 500 errors when unset", () => {
  const empty = getConfig({});
  assert.equal(validateConfig(empty).valid, false);
  assert.equal(validateConfig(empty).warnings.length, 2);

  assert.throws(() => requireEndpoint(empty), (err) => err.statusCode === 500 && /ENDPOINT/.test(err.message));
  assert.throws(() => requirePacsUrl(empty), (err) => err.statusCode === 500 && /PACS_URL/.test(err.message));
});
