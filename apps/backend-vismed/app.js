const dotenv = require("dotenv");
dotenv.config();
const createError = require("http-errors");
const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const logger = require("morgan");

const { getConfig, validateConfig } = require("./config/env");
const { createMwlRouter } = require("./routes/mwl");
const { createStudyStableRouter } = require("./routes/studyStable");
const { createWorklistRuntime } = require("./services/worklistRuntime");
const pacsRouter = require("./routes/pacs");
const ecgForwarderRouter = require("./routes/ecg-forwarder");
const patientViewRouter = require("./routes/patient-view");
const aiRouter = require("./routes/ai");
const simulateRouter = require("./routes/simulate");

const config = getConfig();
const configStatus = validateConfig(config);
if (!configStatus.valid && process.env.NODE_ENV !== "test") {
  console.warn("Konfigurasi backend-vismed belum lengkap:", configStatus.warnings.join("; "));
}

const app = express();
const worklist = createWorklistRuntime();
app.locals.startWorklist = worklist.start;
app.use(cors());

app.use(logger("dev"));
app.use(express.json({ limit: config.requestBodyLimit }));
app.use(
  express.urlencoded({
    extended: false,
    limit: config.requestBodyLimit,
  })
);
app.use(cookieParser());

app.use("/mwl", createMwlRouter({ manager: { lifecycle: worklist.lifecycle } }));
app.use("/pacs/internal", createStudyStableRouter(worklist));
app.use("/pacs", pacsRouter);
app.use("/pacs", ecgForwarderRouter);
app.use("/pacs", patientViewRouter);
app.use("/ai", aiRouter);
app.use("/simulate", simulateRouter);

app.use((req, res, next) => {
  next(createError(404));
});

app.use((err, req, res, next) => {
  console.error("ERROR:", err.message);
  res.status(err.status || 500).json({
    error: err.message,
  });
});

module.exports = app;
