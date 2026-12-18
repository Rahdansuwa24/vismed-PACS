const dotenv = require("dotenv");
dotenv.config();
const createError = require("http-errors");
const express = require("express");
const cookieParser = require("cookie-parser");
const logger = require("morgan");
const { createHash, timingSafeEqual } = require("node:crypto");
const { readFile } = require("node:fs/promises");
const path = require("node:path");

const { getConfig, validateConfig } = require("./config/env");
const { createMwlRouter } = require("./routes/mwl");
const { createStudyStableRouter } = require("./routes/studyStable");
const { createWorklistRuntime } = require("./services/worklist/worklistRuntime");
const pacsRouter = require("./routes/pacs");
const ecgForwarderRouter = require("./routes/ecg-forwarder");
const { createAuth } = require("./services/auth");
const { createAuthRouter } = require("./routes/auth");
const { createDicomwebRouter } = require("./routes/dicomweb");
const { createPatientPortalRouter } = require("./routes/patientPortal");
const aiRouter = require("./routes/ai");
const { createAgentProxy } = require("./services/integrations/agentProxy");
const simulateRouter = require("./routes/simulate");

const config = getConfig();
const configStatus = validateConfig(config);
if (!configStatus.valid && process.env.NODE_ENV !== "test") {
  console.warn("Konfigurasi backend-vismed belum lengkap:", configStatus.warnings.join("; "));
}

const app = express();
const worklist = createWorklistRuntime();
const auth = createAuth(worklist.pool, {
  secret: process.env.VISMED_VIEWER_SECRET,
  origin: process.env.VISMED_PUBLIC_ORIGIN,
  secure: process.env.VISMED_SECURE_COOKIES !== "false",
});
app.locals.startWorklist = worklist.start;
if (process.env.VISMED_TRUST_PROXY === "true") app.set("trust proxy", 1);

app.use(logger(":method :status :response-time ms"));
app.use(cookieParser());
app.get("/healthz", (_req, res) => res.sendStatus(200));
// Preserve the original STOW-RS multipart stream before Express parses bodies.
app.use("/dicom-web", createDicomwebRouter({ auth }));
app.use("/pacs/patient-dicomweb", createDicomwebRouter({ auth, scoped: true }));
app.use("/auth", express.json({ limit: "8kb" }), createAuthRouter(auth));
const clinical = auth.requireRole("RADIOGRAPHER", "DOCTOR");
const radiographer = auth.requireRole("RADIOGRAPHER");
const clinicalPolicy = (req, res, next, writeAccess = radiographer) => auth.sameOrigin(req, res, () =>
  (req.method === "GET" || req.method === "HEAD" ? clinical : writeAccess)(req, res, next));
app.use("/agent", (req, res, next) => clinicalPolicy(req, res, next, clinical),
  express.raw({ type: () => true, limit: config.requestBodyLimit }), createAgentProxy());
app.use(express.json({ limit: config.requestBodyLimit }));
app.use(
  express.urlencoded({
    extended: false,
    limit: config.requestBodyLimit,
  })
);
app.get("/ohif/app-config.js", clinical, async (req, res, next) => {
  try {
    const file = process.env.VISMED_OHIF_CONFIG_FILE || path.resolve(__dirname, "../../infra/docker/ohif/app-config.js");
    const source = await readFile(file, "utf8");
    const write = req.user.role === "RADIOGRAPHER";
    res.set("Cache-Control", "no-cache, no-store, must-revalidate");
    res.type("application/javascript").send(`${source}\nwindow.config.dataSources[0].configuration.dicomUploadEnabled = ${write};\nwindow.config.dataSources[0].configuration.supportsReject = ${write};\n`);
  } catch (error) {
    next(error);
  }
});
const digest = (value) => createHash("sha256").update(value).digest();
const serviceOnly = (req, res, next) => {
  const secret = process.env.VISMED_INTERNAL_TOKEN;
  if (!secret || !timingSafeEqual(digest(secret), digest(req.get("X-Vismed-Internal-Token") || ""))) {
    return res.sendStatus(401);
  }
  return next();
};

app.use("/mwl", clinicalPolicy, createMwlRouter({ manager: { lifecycle: worklist.lifecycle } }));
app.use("/pacs/internal", createStudyStableRouter(worklist));
app.use("/pacs", createPatientPortalRouter({ auth }));
app.use("/pacs", (req, res, next) => {
  const path = req.path.toLowerCase().replace(/\/+$/, "");
  if (req.method === "POST" && ["/ecg-heartbeat", "/ecg-log"].includes(path)) return serviceOnly(req, res, next);
  return clinicalPolicy(req, res, next);
}, pacsRouter, ecgForwarderRouter);
app.use("/ai", (req, res, next) => {
  if (req.method === "POST" && req.path.toLowerCase().replace(/\/+$/, "") === "/dicom-analysis") return serviceOnly(req, res, next);
  return auth.sameOrigin(req, res, () => clinical(req, res, next));
}, aiRouter);
app.use("/simulate", radiographer, auth.sameOrigin, simulateRouter);

app.use((req, res, next) => {
  next(createError(404));
});

app.use((err, req, res, next) => {
  console.error("Request error", err.status || 500);
  res.status(err.status || 500).json({
    error: err.status && err.status < 500 ? err.message : "Layanan belum tersedia",
  });
});

module.exports = app;
