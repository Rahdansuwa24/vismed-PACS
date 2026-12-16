const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

function accessionPaths(directory, accession) {
  const segment = accession.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 64);
  const hash = createHash("sha256").update(accession).digest("hex");
  const safe = accession === segment && /^[A-Za-z0-9_-]/.test(segment) &&
    !segment.startsWith("__") && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment) &&
    !segment.endsWith(".");
  return {
    canonical: path.join(directory, `${safe ? segment : `__${hash}`}.wl`),
    legacy: path.join(directory, `mwl-${segment}.wl`),
  };
}

function readDataset(file, env, runCommand) {
  const result = runCommand(env.DCM2JSON_PATH || "dcm2json", [file], {
    encoding: "utf8",
    timeout: Number(env.MWL_TOOL_TIMEOUT_MS) || 30000,
    maxBuffer: 5 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) throw new Error("Gagal membaca file MWL");
  return JSON.parse(result.stdout);
}

function examineAccession(directory, accession, env, runCommand) {
  const files = accessionPaths(directory, accession);
  const existing = [files.canonical, files.legacy].filter((file) => fs.existsSync(file));
  for (const file of existing) {
    const dataset = readDataset(file, env, runCommand);
    if (dataset["00080050"]?.Value?.[0] !== accession) {
      if (file === files.legacy) continue;
      throw Object.assign(new Error("Nama file MWL sudah dipakai accession lain"), { statusCode: 409 });
    }
    if (file === files.legacy) files.matchedLegacy = file;
    const uid = dataset["0020000D"]?.Value?.[0];
    if (uid && !files.existingUid) files.existingUid = uid;
    if (file === files.canonical) files.matchedCanonical = file;
  }
  return files;
}

module.exports = { examineAccession, readDataset };
