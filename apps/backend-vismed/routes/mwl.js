const express = require("express");
const { createWorklistController } = require("../controllers/worklistController");

function createMwlRouter({ controller = createWorklistController() } = {}) {
  const router = express.Router();

  router.post("/", controller.postLegacyMwl);
  router.get("/get-mwl", controller.getMwl);

  return router;
}

const router = createMwlRouter();
router.createMwlRouter = createMwlRouter;

module.exports = router;
