const express = require("express");
const multer = require("multer");
const path = require("node:path");
const aiController = require("../controllers/ai");
const { getConfig } = require("../config/env");

const router = express.Router();
const allowedTypes = {
  ".png": ["image/png"],
  ".jpg": ["image/jpeg"],
  ".jpeg": ["image/jpeg"],
  ".dcm": ["application/dicom", "application/octet-stream"],
};
const upload = multer({
  dest: getConfig().uploadTempDir,
  limits: { files: 1, fileSize: 16 * 1024 * 1024, fields: 4, fieldSize: 256 * 1024, parts: 6 },
  fileFilter(req, file, cb) {
    const types = allowedTypes[path.extname(file.originalname).toLowerCase()];
    if (types?.includes(file.mimetype)) return cb(null, true);
    cb(new Error("unsupported file"));
  },
}).array("files", 1);

router.get("/chatbot", aiController.handleChatbot);
router.post("/chatbot", (req, res, next) => {
  upload(req, res, err => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      return res.status(413).json({ error: "Unggah satu berkas (maksimal 16 MiB) dengan isian yang sesuai batas." });
    }
    return res.status(400).json({ error: "Unggahan tidak valid. Pilih DICOM, PNG, atau JPEG." });
  });
}, aiController.handleChatbot);
router.post("/dicom-analysis", aiController.handleDicomAnalysisCallback);
router.get("/models", aiController.getModels);
router.get("/status", aiController.getStatus);

module.exports = router;
