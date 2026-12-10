const express = require("express");
const { createWorklistController } = require("../controllers/worklistController");

function createSimulateRouter({ controller = createWorklistController() } = {}) {
  const router = express.Router();

  router.post("/kirim-mwl", controller.sendSimulatedMwl);

  return router;
}

const router = createSimulateRouter();
router.createSimulateRouter = createSimulateRouter;

module.exports = router;
