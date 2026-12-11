const express = require("express");
const {
  createPatientViewController,
} = require("../controllers/patientViewController");

function createPatientViewRouter({
  controller = createPatientViewController(),
} = {}) {
  const router = express.Router();

  router.get("/patient-view", controller.getPatientView);

  return router;
}

const router = createPatientViewRouter();
router.createPatientViewRouter = createPatientViewRouter;

module.exports = router;
