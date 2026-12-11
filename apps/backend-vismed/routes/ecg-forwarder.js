const express = require("express");
const {
  createEcgForwarderController,
} = require("../controllers/ecgForwarderController");

function createEcgForwarderRouter({
  controller = createEcgForwarderController(),
} = {}) {
  const router = express.Router();

  router.post("/ecg-heartbeat", controller.postHeartbeat);
  router.get("/ecg-status", controller.getStatus);
  router.post("/ecg-log", controller.postLog);
  router.get("/ecg-logs", controller.getLogs);

  return router;
}

const router = createEcgForwarderRouter();
router.createEcgForwarderRouter = createEcgForwarderRouter;

module.exports = router;
