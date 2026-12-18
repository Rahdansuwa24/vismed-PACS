const express = require("express");
const axios = require("axios");
const { getConfig } = require("../config/env");
const { sendUpstreamError, getBodyValue } = require("../utils/requestHelpers");
const { createWorklistLifecycle } = require("../services/worklist/worklistLifecycle");

async function echoModality(target, config = getConfig()) {
  await axios.post(`${config.orthancUrl}/modalities/${encodeURIComponent(target)}/echo`,
    { Timeout: 5 }, { auth: config.orthancAuth, timeout: 8000, maxRedirects: 0 });
}

function createWorklistManagerRouter({ lifecycle = createWorklistLifecycle(), echo = echoModality } = {}) {
  const router = express.Router();
  const handle = (handler) => async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      sendUpstreamError(res, error, "Operasi Worklist Manager gagal");
    }
  };
  router.get("/", handle(async (req, res) => {
    const { orders, mappings, observations } = await lifecycle.read();
    res.json({ orders, mappings, observations });
  }));
  router.post("/orders", handle(async (req, res) => {
    res.status(201).json(await lifecycle.create(req.body || {}));
  }));
  router.post("/orders/:id/:action", handle(async (req, res) => {
    res.json(await lifecycle.change(req.params.id, req.params.action, req.body || {}));
  }));
  router.put("/mappings/:code", handle(async (req, res) => {
    res.json(await lifecycle.saveMapping(req.params.code.trim(), req.body || {}));
  }));
  router.post("/housekeeping", handle(async (req, res) => {
    res.json(await lifecycle.housekeeping());
  }));
  router.post("/echo", handle(async (req, res) => {
    const target = getBodyValue(req.body, "target");
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(target)) {
      return res.status(400).json({ error: "Gunakan ID modalitas yang terdaftar di Orthanc" });
    }
    let status = "SUCCESS";
    try {
      await echo(target);
    } catch {
      status = "FAILED";
    }
    const observation = await lifecycle.recordObservation({
      protocol: "C-ECHO", target, status, source: "Orthanc REST", at: new Date().toISOString(),
    });
    return res.status(status === "SUCCESS" ? 200 : 502).json({
      ...observation, ...(status === "FAILED" && { error: "C-ECHO gagal atau target tidak tersedia di Orthanc" }),
    });
  }));
  router.post("/find-observations", handle(async (req, res) => {
    const target = getBodyValue(req.body, "target");
    const status = getBodyValue(req.body, "status");
    const at = new Date(getBodyValue(req.body, "at"));
    if (!/^[\x20-\x7e]{1,16}$/.test(target) || !["SUCCESS", "FAILED"].includes(status) ||
        !Number.isFinite(+at) || +at > Date.now()) {
      return res.status(400).json({ error: "Isi AET pemanggil, hasil, dan waktu C-FIND yang telah diobservasi" });
    }
    return res.status(201).json(await lifecycle.recordObservation({
      protocol: "C-FIND", target, status, at: at.toISOString(), source: "Log Orthanc (input operator)",
    }));
  }));
  return router;
}

module.exports = { createWorklistManagerRouter };
