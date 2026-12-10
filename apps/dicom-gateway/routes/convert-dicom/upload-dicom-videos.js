const express = require("express");
const multer = require("multer");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const PY_SCRIPT_PATH = path.join(__dirname, "make_video_dicom.py");
const SOP_CLASS = "1.2.840.10008.5.1.4.1.1.77.1.4.1";
const TRANSFER_SYNTAX = "1.2.840.10008.1.2.4.102";
const ALLOWED_VIDEO_EXTENSIONS = new Set([
  ".mp4",
  ".mov",
  ".avi",
  ".mkv",
  ".mpeg",
  ".mpg",
  ".webm",
]);

function createHttpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function safeString(value) {
  return String(value ?? "").replace(/[\r\n]/g, " ").trim();
}

function normalizeDate(value) {
  const date = safeString(value).replace(/[-/.]/g, "");
  if (!/^\d{8}$/.test(date)) {
    throw createHttpError("date harus berformat YYYYMMDD atau YYYY-MM-DD", 400);
  }
  return date;
}

function normalizeTime(value) {
  let time = safeString(value).replace(/[:.]/g, "");
  if (/^\d{4}$/.test(time)) time += "00";
  if (
    !/^\d{6}$/.test(time) ||
    Number(time.slice(0, 2)) > 23 ||
    Number(time.slice(2, 4)) > 59 ||
    Number(time.slice(4, 6)) > 59
  ) {
    throw createHttpError("time harus berformat HHMMSS atau HH:MM", 400);
  }
  return time;
}

function generateUID() {
  const timestamp = BigInt(Date.now());
  const random = BigInt(Math.floor(Math.random() * 1e10));
  return `2.25.${timestamp * BigInt(1e10) + random}`;
}

function parseFrameRate(value) {
  const [numerator, denominator = "1"] = String(value || "").split("/");
  const rate = Number(numerator) / Number(denominator);
  return Number.isFinite(rate) && rate > 0 ? rate : 0;
}

function probeVideo(videoPath, execute = spawnSync, ffprobeBin = "ffprobe") {
  const result = execute(
    ffprobeBin,
    ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", videoPath],
    { encoding: "utf8", timeout: 30000, maxBuffer: 5 * 1024 * 1024 },
  );
  if (result.error || result.status !== 0) {
    throw createHttpError(result.error?.message || result.stderr?.trim() || "ffprobe gagal membaca video", 422);
  }

  let info;
  try {
    info = JSON.parse(result.stdout || "");
  } catch {
    throw createHttpError("ffprobe mengembalikan metadata video yang tidak valid", 422);
  }

  const stream = info.streams?.find((item) => item.codec_type === "video");
  if (!stream) throw createHttpError("File tidak berisi video stream yang valid", 422);

  const fps = parseFrameRate(stream.avg_frame_rate) || parseFrameRate(stream.r_frame_rate);
  const width = Number(stream.width);
  const height = Number(stream.height);
  const duration = Number(stream.duration || info.format?.duration || 0);
  const parsedFrames = Number.parseInt(stream.nb_frames, 10);
  const totalFrames = Number.isFinite(parsedFrames) && parsedFrames > 0
    ? parsedFrames
    : Math.round(duration * fps);

  if (!fps || width <= 0 || height <= 0 || totalFrames <= 0) {
    throw createHttpError("Video memiliki frame rate, dimensi, atau jumlah frame yang tidak valid", 422);
  }

  return { width, height, fps, duration, totalFrames };
}

function getUploadMiddleware(upload, req, res, next) {
  upload.single("video")(req, res, (error) => {
    if (!error) return next();
    const statusCode = error.code === "LIMIT_FILE_SIZE" ? 413 : error.statusCode || 400;
    return res.status(statusCode).json({
      error: statusCode === 413 ? "Ukuran video melebihi batas upload." : error.message,
    });
  });
}

function createUploadVideoRouter({
  env = process.env,
  execute = spawnSync,
  probe,
  tempDir,
  maxVideoBytes,
} = {}) {
  const router = express.Router();
  const workingDirectory = tempDir || env.VIDEO_TEMP_DIR || os.tmpdir();
  const sizeLimit = Number(maxVideoBytes || env.MAX_VIDEO_BYTES) || 500 * 1024 * 1024;
  fs.mkdirSync(workingDirectory, { recursive: true });

  const upload = multer({
    dest: workingDirectory,
    limits: { fileSize: sizeLimit },
    fileFilter(req, file, callback) {
      const extension = path.extname(file.originalname || "").toLowerCase();
      if (!file.mimetype?.startsWith("video/") || !ALLOWED_VIDEO_EXTENSIONS.has(extension)) {
        return callback(createHttpError("File harus berformat video yang didukung", 415));
      }
      callback(null, true);
    },
  });
  const inspectVideo = probe || ((filePath) => probeVideo(filePath, execute, env.FFPROBE_BIN || "ffprobe"));

  router.post("/upload-video", (req, res, next) => getUploadMiddleware(upload, req, res, next), async (req, res) => {
    const inputPath = req.file?.path;
    if (!inputPath) return res.status(400).json({ error: "No video uploaded" });

    const mp4Path = `${inputPath}_h264.mp4`;
    const dcmPath = `${inputPath}_output.dcm`;
    const paramsPath = `${inputPath}_params.json`;

    try {
      const metadata = {
        patientID: safeString(req.body.patientID),
        patientName: safeString(req.body.name),
        modality: safeString(req.body.modality).toUpperCase(),
        bodypart: safeString(req.body.bodypart).toUpperCase(),
        date: normalizeDate(req.body.date),
        time: normalizeTime(req.body.time),
      };
      const missingFields = Object.entries(metadata)
        .filter(([, value]) => !value)
        .map(([field]) => field);
      if (missingFields.length) {
        throw createHttpError(`Metadata wajib belum lengkap: ${missingFields.join(", ")}`, 400);
      }

      const sourceInfo = inspectVideo(inputPath);
      const ffmpegArgs = [
        "-y",
        "-i",
        inputPath,
        "-c:v",
        "libx264",
        "-profile:v",
        "high",
        "-level",
        "4.1",
        "-pix_fmt",
        "yuv420p",
        "-vf",
        "scale=trunc(iw/2)*2:trunc(ih/2)*2",
        "-movflags",
        "+faststart",
        "-g",
        "30",
        "-keyint_min",
        "30",
        "-sc_threshold",
        "0",
        "-bf",
        "0",
        "-crf",
        "18",
        "-an",
        "-f",
        "mp4",
        mp4Path,
      ];
      const ffmpegResult = execute(env.FFMPEG_BIN || "ffmpeg", ffmpegArgs, {
        encoding: "utf8",
        timeout: Number(env.VIDEO_TOOL_TIMEOUT_MS) || 300000,
        maxBuffer: 5 * 1024 * 1024,
      });
      if (ffmpegResult.error || ffmpegResult.status !== 0) {
        throw createHttpError(
          ffmpegResult.error?.message || ffmpegResult.stderr?.trim() || "ffmpeg gagal mengonversi video",
          422,
        );
      }

      const videoInfo = inspectVideo(mp4Path);
      const params = {
        mp4Path,
        dcmPath,
        studyUID: generateUID(),
        seriesUID: generateUID(),
        sopUID: generateUID(),
        width: videoInfo.width,
        height: videoInfo.height,
        fps: videoInfo.fps,
        totalFrames: videoInfo.totalFrames,
        patientName: metadata.patientName,
        patientID: metadata.patientID,
        patientDOB: safeString(req.body.patientDOB),
        patientSex: safeString(req.body.patientSex),
        modality: metadata.modality,
        bodypart: metadata.bodypart,
        seriesDescription: safeString(req.body.seriesDescription) || "Endoscopy Video",
        manufacturer: safeString(req.body.manufacturer) || "CUSTOM",
        modelName: safeString(req.body.modelName) || "VideoConverter",
        institution: safeString(req.body.institution),
        accessionNumber: safeString(req.body.accessionNumber),
        referringPhysician: safeString(req.body.referringPhysician),
        date: metadata.date,
        time: metadata.time,
      };
      fs.writeFileSync(paramsPath, JSON.stringify(params), { encoding: "utf8", flag: "wx" });

      const pythonResult = execute(
        env.PYTHON_BIN || "python",
        [PY_SCRIPT_PATH, "--params", paramsPath],
        {
          encoding: "utf8",
          timeout: Number(env.VIDEO_TOOL_TIMEOUT_MS) || 300000,
          maxBuffer: 5 * 1024 * 1024,
        },
      );
      if (pythonResult.error || pythonResult.status !== 0) {
        throw createHttpError(
          pythonResult.error?.message || pythonResult.stderr?.trim() || "Python gagal membuat DICOM",
          500,
        );
      }

      const parts = String(pythonResult.stdout || "").trim().split("|");
      if (parts[0] !== "OK" || !fs.existsSync(dcmPath) || fs.statSync(dcmPath).size < 500) {
        throw createHttpError("DICOM tidak berhasil dibuat atau ukurannya tidak valid", 500);
      }

      const orthancUrl = (
        env.ORTHANC_URL ||
        `http://${env.ORTHANC_HOST || "127.0.0.1"}:${env.ORTHANC_REST_PORT || "8042"}`
      ).replace(/\/$/, "");
      const username = env.ORTHANC_USERNAME || env.ORTHANC_USER || "";
      const password = env.ORTHANC_PASSWORD || env.ORTHANC_PASS || "";
      const headers = { "Content-Type": "application/dicom" };
      if (username || password) {
        headers.Authorization = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
      }

      let orthancResponse;
      try {
        orthancResponse = await fetch(`${orthancUrl}/instances`, {
          method: "POST",
          headers,
          body: fs.readFileSync(dcmPath),
        });
      } catch (networkError) {
        throw createHttpError(
          `Gagal terhubung ke Orthanc: ${networkError.message}`,
          502,
        );
      }
      const responseBody = await orthancResponse.text();
      let orthancData;
      try {
        orthancData = responseBody ? JSON.parse(responseBody) : {};
      } catch {
        orthancData = { detail: responseBody };
      }
      if (!orthancResponse.ok) {
        throw createHttpError(
          `Orthanc menolak DICOM (${orthancResponse.status})`,
          orthancResponse.status,
        );
      }

      return res.json({
        status: "OK",
        message: "DICOM Video berhasil dikirim ke Orthanc",
        dicom: {
          studyUID: params.studyUID,
          seriesUID: params.seriesUID,
          sopUID: params.sopUID,
          sopClass: SOP_CLASS,
          transferSyntax: TRANSFER_SYNTAX,
          orthanc: orthancData,
        },
        video: {
          resolution: `${videoInfo.width}x${videoInfo.height}`,
          frames: videoInfo.totalFrames,
          fps: Number(videoInfo.fps.toFixed(2)),
          duration: Number(videoInfo.duration.toFixed(1)),
          sizeMB: parts[1],
        },
        patient: {
          name: metadata.patientName,
          id: metadata.patientID,
          dob: params.patientDOB,
          sex: params.patientSex,
        },
        study: {
          modality: metadata.modality,
          bodypart: metadata.bodypart,
          date: metadata.date,
          time: metadata.time,
        },
      });
    } catch (error) {
      console.error("Endoscopy video conversion failed:", error.message);
      return res.status(error.statusCode || 500).json({ error: error.message });
    } finally {
      for (const filePath of [inputPath, mp4Path, dcmPath, paramsPath]) {
        if (!filePath || !fs.existsSync(filePath)) continue;
        try {
          fs.rmSync(filePath, { force: true });
        } catch (error) {
          console.error("Unable to remove temporary conversion file:", error.message);
        }
      }
    }
  });

  return router;
}

const router = createUploadVideoRouter();
module.exports = router;
module.exports.createUploadVideoRouter = createUploadVideoRouter;
module.exports.probeVideo = probeVideo;
