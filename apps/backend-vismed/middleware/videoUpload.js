const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const { getConfig } = require("../config/env");

const ALLOWED_VIDEO_EXTENSIONS = new Set([
  ".mp4",
  ".mov",
  ".avi",
  ".mkv",
  ".mpeg",
  ".mpg",
  ".webm",
]);

/**
 * Create Express middleware that validates video file type and size into a temp directory.
 */
function createVideoUploadMiddleware({
  tempDir,
  maxUploadBytes = getConfig().maxVideoUploadBytes,
  configProvider = getConfig,
} = {}) {
  const storage = multer.diskStorage({
    destination(req, file, callback) {
      const targetDir = tempDir || configProvider().uploadTempDir;
      try {
        fs.mkdirSync(targetDir, { recursive: true });
        callback(null, targetDir);
      } catch (err) {
        callback(err);
      }
    },
    filename(req, file, callback) {
      callback(null, crypto.randomBytes(16).toString("hex"));
    },
  });

  const upload = multer({
    storage,
    limits: { fileSize: maxUploadBytes },
    fileFilter(req, file, callback) {
      const extension = path.extname(file.originalname || "").toLowerCase();
      if (
        !file.mimetype?.startsWith("video/") ||
        !ALLOWED_VIDEO_EXTENSIONS.has(extension)
      ) {
        const error = new Error("Format file harus berupa video yang didukung.");
        error.statusCode = 415;
        return callback(error);
      }
      return callback(null, true);
    },
  });

  return function videoUploadMiddleware(req, res, next) {
    upload.single("video")(req, res, (error) => {
      if (!error) return next();
      const status = error.code === "LIMIT_FILE_SIZE" ? 413 : error.statusCode || 400;
      return res.status(status).json({
        error: status === 413 ? "Ukuran video melebihi batas upload." : error.message,
      });
    });
  };
}

module.exports = {
  ALLOWED_VIDEO_EXTENSIONS,
  createVideoUploadMiddleware,
};
