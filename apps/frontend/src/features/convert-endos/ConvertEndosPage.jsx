import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import "./mis.css";
import ConvertFooter from "./components/ConvertFooter";
import ConvertHeader from "./components/ConvertHeader";
import ConvertPatientSidebar from "./components/ConvertPatientSidebar";
import ConvertVideoViewer from "./components/ConvertVideoViewer";

const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
const ALLOWED_VIDEO_EXTENSIONS = new Set([
  ".avi",
  ".mkv",
  ".mov",
  ".mp4",
  ".mpeg",
  ".mpg",
  ".webm",
  ".wmv",
]);

function getValue(...values) {
  const value = values.find((item) => item !== undefined && item !== null && item !== "");
  return value === undefined ? "" : String(value).trim();
}

function mapWorklistPatient(patient, index) {
  const rawId = getValue(patient.id, patient.patientID, patient.PatientID, index);

  return {
    id: `${rawId}_${index}`,
    rawId,
    name: getValue(patient.name, patient.PatientName),
    modality: getValue(patient.modality, patient.Modality),
    bodypart: getValue(patient.bodypart, patient.BodyPartExamined),
    date: getValue(
      patient.date,
      patient.StudyDate,
      patient.ScheduledProcedureStepStartDate,
    ),
    time: getValue(
      patient.time,
      patient.StudyTime,
      patient.ScheduledProcedureStepStartTime,
    ),
    accessionNumber: getValue(patient.accessionNumber, patient.AccessionNumber),
    patientDOB: getValue(patient.patientDOB, patient.dob, patient.birthDate, patient.PatientBirthDate),
    patientSex: getValue(patient.patientSex, patient.sex, patient.PatientSex),
    seriesDescription: getValue(patient.seriesDescription, patient.procedureDesc, patient.study),
    videos: [],
  };
}

function formatDateForDicom(value) {
  return getValue(value).replace(/[-/.]/g, "");
}

function formatTimeForDicom(value) {
  const cleanTime = getValue(value).replace(/[:.]/g, "");
  return cleanTime ? cleanTime.padEnd(6, "0").slice(0, 6) : "";
}

function getErrorMessage(error, fallback) {
  const message = error.response?.data?.error || error.response?.data || error.message;
  return typeof message === "string" ? message : fallback;
}

export default function ConvertEndosPage() {
  const navigate = useNavigate();
  const [patients, setPatients] = useState([]);
  const [currentPatient, setCurrentPatient] = useState(null);
  const [currentVideo, setCurrentVideo] = useState(0);
  const [isLoadingPatients, setIsLoadingPatients] = useState(true);
  const [patientLoadError, setPatientLoadError] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoadingPatients(true);

    axios
      .get("/pacs/get-mwl", { signal: controller.signal })
      .then((response) => {
        if (!Array.isArray(response.data)) {
          throw new Error("Respons worklist tidak valid");
        }

        setPatients(response.data.map(mapWorklistPatient));
        setPatientLoadError("");
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setPatientLoadError(
            getErrorMessage(error, "Gagal memuat data worklist pasien."),
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingPatients(false);
        }
      });

    return () => controller.abort();
  }, []);

  const handleSelect = (event) => {
    const patient = patients.find((item) => item.id === event.target.value);
    if (!patient) {
      setCurrentPatient(null);
      return;
    }

    setCurrentPatient(patient);
    setCurrentVideo(0);
    setUploadNotice(null);
  };

  const handleUpload = (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    setUploadNotice(null);

    if (!files.length) return;
    if (isUploading) return;
    if (!currentPatient) {
      setUploadNotice({ type: "error", text: "Pilih pasien sebelum menambahkan video." });
      return;
    }

    const invalidFile = files.find((file) => {
      const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
      const validMime = !file.type || file.type.startsWith("video/") ||
        file.type === "application/octet-stream";

      return (
        file.size <= 0 ||
        file.size > MAX_VIDEO_BYTES ||
        !ALLOWED_VIDEO_EXTENSIONS.has(extension) ||
        !validMime
      );
    });

    if (invalidFile) {
      setUploadNotice({
        type: "error",
        text: `${invalidFile.name}: pilih video MP4, MOV, AVI, MKV, MPEG, WebM, atau WMV berukuran maksimal 500 MB.`,
      });
      return;
    }

    const updatedPatient = {
      ...currentPatient,
      videos: [...currentPatient.videos, ...files],
    };

    setCurrentPatient(updatedPatient);
    setPatients((previous) =>
      previous.map((patient) =>
        patient.id === updatedPatient.id ? updatedPatient : patient,
      ),
    );
    setCurrentVideo(updatedPatient.videos.length - files.length);
  };

  const next = () => {
    if (currentPatient && currentVideo < currentPatient.videos.length - 1) {
      setCurrentVideo((previous) => previous + 1);
    }
  };

  const prev = () => {
    if (currentPatient && currentVideo > 0) {
      setCurrentVideo((previous) => previous - 1);
    }
  };

  const getMissingMetadata = () => {
    const metadata = {
      patientID: currentPatient?.rawId,
      name: currentPatient?.name,
      modality: currentPatient?.modality,
      bodypart: currentPatient?.bodypart,
      date: formatDateForDicom(currentPatient?.date),
      time: formatTimeForDicom(currentPatient?.time),
    };

    return Object.entries(metadata)
      .filter(([, value]) => !getValue(value))
      .map(([key]) => key);
  };

  const appendMetadata = (formData) => {
    const metadata = {
      patientID: currentPatient.rawId,
      name: currentPatient.name.replace(/\s+/g, "^"),
      modality: currentPatient.modality,
      bodypart: currentPatient.bodypart,
      date: formatDateForDicom(currentPatient.date),
      time: formatTimeForDicom(currentPatient.time),
      accessionNumber: currentPatient.accessionNumber,
      patientDOB: formatDateForDicom(currentPatient.patientDOB),
      patientSex: currentPatient.patientSex,
      seriesDescription: currentPatient.seriesDescription,
    };

    Object.entries(metadata).forEach(([key, value]) => {
      if (getValue(value)) formData.append(key, value);
    });
  };

  const handleSave = async () => {
    if (isUploading) return;
    if (!currentPatient) {
      setUploadNotice({ type: "error", text: "Pilih pasien terlebih dahulu." });
      return;
    }
    if (!currentPatient.videos.length) {
      setUploadNotice({ type: "error", text: "Tambahkan video terlebih dahulu." });
      return;
    }

    const missingMetadata = getMissingMetadata();
    if (missingMetadata.length) {
      setUploadNotice({
        type: "error",
        text: `Metadata pasien belum lengkap: ${missingMetadata.join(", ")}.`,
      });
      return;
    }

    setIsUploading(true);
    setUploadNotice(null);
    let uploadedCount = 0;

    try {
      for (const video of currentPatient.videos) {
        const formData = new FormData();
        formData.append("video", video);
        appendMetadata(formData);
        await axios.post("/pacs/upload-videos", formData);
        uploadedCount += 1;
      }

      setCurrentPatient(null);
      setCurrentVideo(0);
      setPatients((previous) =>
        previous.map((patient) => ({ ...patient, videos: [] })),
      );
      setUploadNotice({
        type: "success",
        text: `${uploadedCount} video berhasil dikonversi dan dikirim ke PACS.`,
      });
    } catch (error) {
      const remainingVideos = currentPatient.videos.slice(uploadedCount);
      const updatedPatient = { ...currentPatient, videos: remainingVideos };
      setCurrentPatient(updatedPatient);
      setPatients((previous) =>
        previous.map((patient) =>
          patient.id === updatedPatient.id ? updatedPatient : patient,
        ),
      );
      setCurrentVideo(0);
      const partialMessage = uploadedCount
        ? `${uploadedCount} video berhasil dikirim. `
        : "";
      setUploadNotice({
        type: "error",
        text: `${partialMessage}Upload berikutnya gagal: ${getErrorMessage(
          error,
          "Terjadi kesalahan saat mengirim video.",
        )} Video yang belum berhasil tetap tersedia untuk dicoba ulang.`,
      });
    } finally {
      setIsUploading(false);
    }
  };

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate("/vismed");
    }
  };

  return (
    <div className="misv-root">
      <ConvertHeader onBack={handleBack} />
      {patientLoadError && (
        <p role="alert" className="misv-message misv-message-error">
          {patientLoadError}
        </p>
      )}
      <div className="misv-layout">
        <ConvertPatientSidebar
          patients={patients}
          currentPatient={currentPatient}
          handleSelect={handleSelect}
          isLoading={isLoadingPatients}
          disabled={isUploading}
        />
        <ConvertVideoViewer
          currentPatient={currentPatient}
          currentVideo={currentVideo}
        />
      </div>
      <ConvertFooter
        currentPatient={currentPatient}
        currentVideo={currentVideo}
        handleUpload={handleUpload}
        handleSave={handleSave}
        next={next}
        prev={prev}
        isUploading={isUploading}
        uploadNotice={uploadNotice}
      />
    </div>
  );
}
