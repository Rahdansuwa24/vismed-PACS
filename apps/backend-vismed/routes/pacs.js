const express = require("express");
const { createPacsController } = require("../controllers/pacsController");
const { createWorklistController } = require("../controllers/worklistController");
const { createVideoUploadMiddleware } = require("../middleware/videoUpload");

function createPacsRouter({
  pacsController = createPacsController(),
  worklistController = createWorklistController(),
  uploadMiddleware = createVideoUploadMiddleware(),
} = {}) {
  const router = express.Router();

  router.get("/studies", pacsController.getStudies);
  router.get("/system-status", pacsController.getSystemStatus);
  // Compatibility alias for clients still querying MWL under /pacs/get-mwl.
  router.get("/get-mwl", worklistController.getMwl);
  router.post("/upload-videos", uploadMiddleware, pacsController.uploadVideo);

  return router;
}

const router = createPacsRouter();
router.createPacsRouter = createPacsRouter;

module.exports = router;
