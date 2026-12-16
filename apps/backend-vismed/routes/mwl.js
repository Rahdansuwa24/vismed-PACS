const express = require("express");
const { createWorklistController } = require("../controllers/worklistController");
const { createWorklistManagerRouter } = require("./worklistManager");

function createMwlRouter({ controller = createWorklistController(), manager } = {}) {
  const router = express.Router();

  router.post("/", controller.postLegacyMwl);
  router.get("/get-mwl", controller.getMwl);
  router.use("/manager", createWorklistManagerRouter(manager));

  return router;
}

const router = createMwlRouter();
router.createMwlRouter = createMwlRouter;

module.exports = router;
