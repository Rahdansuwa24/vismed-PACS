const { describeOnnxClassification } = require("./onnxClassification");
const {
  formatDicomDate,
  formatValue,
  normalizeDicomPersonName,
} = require("./aiResponse");
const { getViewerLinks, isViewerRequest } = require("./dicomViewer");

const DICOM_FAST_SUMMARY_ENABLED =
  process.env.DICOM_FAST_SUMMARY_ENABLED !== "false";

function buildStudyDisambiguationResponse(dicomContext) {
  let parsed;

  try {
    parsed = JSON.parse(dicomContext);
  } catch {
    return null;
  }

  if (parsed.source !== "Orthanc study candidates") {
    return null;
  }

  const candidates = Array.isArray(parsed.candidates)
    ? parsed.candidates
    : [];

  if (!candidates.length) {
    return null;
  }

  const lines = [
    "Saya menemukan lebih dari satu studi untuk pasien tersebut.",
    "Silakan pilih salah satu pemeriksaan berikut untuk dianalisis:",
    "",
  ];

  candidates.forEach((study, index) => {
    lines.push(`Pemeriksaan ${index + 1}:`);
    lines.push(
      `Nama pasien: ${formatValue(normalizeDicomPersonName(study.patientName))}`
    );
    lines.push(`ID pasien: ${formatValue(study.patientId)}`);
    lines.push(`Tanggal studi: ${formatDicomDate(study.studyDate)}`);
    lines.push(`Modalitas: ${formatValue(study.modality)}`);
    lines.push(`Deskripsi studi: ${formatValue(study.studyDescription)}`);
    lines.push(`Jumlah seri: ${formatValue(study.seriesCount)}`);
    lines.push(`[STUDY_CANDIDATE:${study.orthancStudyId}]`);
    lines.push("");
  });

  return lines.join("\n").trim();
}

function buildImageAvailabilityLine(prompt, viewerLinks) {
  if (!isViewerRequest(prompt)) {
    return "";
  }

  if (!viewerLinks.length) {
    return "Viewer: Link OHIF tidak tersedia untuk studi ini.";
  }

  return `Viewer: ${viewerLinks[0].viewerUrl}`;
}

function buildFastDicomResponse(prompt, dicomContext, answerLevel) {
  if (!DICOM_FAST_SUMMARY_ENABLED || !dicomContext) {
    return null;
  }

  let parsed;

  try {
    parsed = JSON.parse(dicomContext);
  } catch {
    return null;
  }

  if (
    parsed.source !== "Orthanc + decode-dicom extractor" &&
    parsed.source !== "Orthanc + decode-dicom study-analysis"
  ) {
    return null;
  }

  if (!/hasil\s+pemeriksaan|simpul|kesimpulan|ringkas|rangkuman|resume|ikhtisar|tampil|tampilkan|gambar|viewer|citra/i.test(prompt)) {
    return null;
  }

  if (!parsed.studiesFound) {
    return [
      "Data pemeriksaan belum ditemukan di Orthanc untuk pasien tersebut.",
      "Kesimpulan: belum ada data studi yang bisa disimpulkan.",
      "Batasan: AI tidak boleh membuat hasil pemeriksaan tanpa data DICOM atau laporan klinis.",
    ].join("\n");
  }

  const study = parsed.studies?.[0];
  const metadata = study?.extracted?.studyMetadata || {};
  const orthancPatient = study?.orthanc?.patientTags || {};
  const orthancStudy = study?.orthanc?.studyTags || {};
  const viewerLinks = getViewerLinks(prompt, "", dicomContext);
  const viewerLine = buildImageAvailabilityLine(prompt, viewerLinks);
  const patientName = normalizeDicomPersonName(
    metadata.PatientName || orthancPatient.PatientName || parsed.query?.patientName
  );
  const modality = metadata.Modality || orthancStudy.Modality;
  const rows = metadata.Rows;
  const columns = metadata.Columns;
  const imageSize = rows && columns ? `${rows} x ${columns}` : "-";
  const mediaTypes = study?.extracted?.mediaTypes?.length
    ? study.extracted.mediaTypes.join(", ")
    : "-";
  const analysisSummary = study?.extracted?.aiResponse?.response;
  const lines = [
    "Berikut ringkasan pemeriksaan berdasarkan data DICOM yang tersedia.",
    `Nama pasien: ${formatValue(patientName)}`,
    `ID pasien: ${formatValue(metadata.PatientID || orthancPatient.PatientID)}`,
    `Jenis kelamin: ${formatValue(metadata.PatientSex || orthancPatient.PatientSex)}`,
    `Tanggal studi: ${formatDicomDate(metadata.StudyDate || orthancStudy.StudyDate)}`,
    `Modalitas: ${formatValue(modality)}`,
    `Deskripsi studi: ${formatValue(metadata.StudyDescription || orthancStudy.StudyDescription)}`,
    `Deskripsi seri: ${formatValue(metadata.SeriesDescription)}`,
    `Bagian tubuh: ${formatValue(metadata.BodyPartExamined)}`,
    `Jumlah instance: ${formatValue(study?.extracted?.totalInstances)}`,
    `Jumlah gambar/frame dikirim ke AI: ${formatValue(study?.extracted?.sentImages)}`,
    `Ukuran citra: ${imageSize}`,
  ];

  if (viewerLine) {
    lines.push(viewerLine);
  }

  // Always show AI narrative if available (from callback aiResponse)
  if (analysisSummary) {
    lines.push("");
    lines.push(analysisSummary);
    lines.push("");
    lines.push("Batasan: hasil analisis AI perlu dikonfirmasi oleh dokter/radiolog.");
  } else if (answerLevel?.name === "Menyimpulkan data") {
    lines.push(
      `\nKesimpulan: data menunjukkan pemeriksaan ${formatValue(
        modality
      )} dengan deskripsi ${formatValue(
        metadata.StudyDescription || orthancStudy.StudyDescription
      )}. Tidak ada temuan klinis atau diagnosis yang dapat dipastikan dari metadata saja.`
    );
    lines.push(
      "Batasan: ringkasan ini dibuat dari metadata dan konteks ekstraksi DICOM, bukan interpretasi radiolog atas citra."
    );
  }

  return lines.join("\n");
}

function buildDicomMetadataFallbackResponse(prompt, dicomContext, reason) {
  if (!dicomContext) {
    return null;
  }

  let parsed;

  try {
    parsed = JSON.parse(dicomContext);
  } catch {
    return null;
  }

  if (
    parsed.source !== "Orthanc + decode-dicom extractor" &&
    parsed.source !== "Orthanc + decode-dicom study-analysis"
  ) {
    return null;
  }

  if (!parsed.studiesFound) {
    return [
      "Data pemeriksaan belum ditemukan di Orthanc untuk pasien tersebut.",
      "Kesimpulan: belum ada data studi yang bisa disimpulkan.",
      "Batasan: AI tidak boleh membuat hasil pemeriksaan tanpa data DICOM atau laporan klinis.",
    ].join("\n");
  }

  const study = parsed.studies?.[0];
  const metadata = study?.extracted?.studyMetadata || {};
  const orthancPatient = study?.orthanc?.patientTags || {};
  const orthancStudy = study?.orthanc?.studyTags || {};
  const viewerLinks = getViewerLinks(prompt, "", dicomContext);
  const viewerLine = buildImageAvailabilityLine(prompt, viewerLinks);
  const patientName = normalizeDicomPersonName(
    metadata.PatientName || orthancPatient.PatientName || parsed.query?.patientName
  );
  const modality = metadata.Modality || orthancStudy.Modality;
  const rows = metadata.Rows;
  const columns = metadata.Columns;
  const imageSize = rows && columns ? `${rows} x ${columns}` : "-";
  const mediaTypes = study?.extracted?.mediaTypes?.length
    ? study.extracted.mediaTypes.join(", ")
    : "-";
  const lines = [
    "Berikut ringkasan pemeriksaan berdasarkan metadata DICOM yang tersedia.",
    `Nama pasien: ${formatValue(patientName)}`,
    `ID pasien: ${formatValue(metadata.PatientID || orthancPatient.PatientID)}`,
    `Jenis kelamin: ${formatValue(metadata.PatientSex || orthancPatient.PatientSex)}`,
    `Tanggal studi: ${formatDicomDate(metadata.StudyDate || orthancStudy.StudyDate)}`,
    `Modalitas: ${formatValue(modality)}`,
    `Deskripsi studi: ${formatValue(metadata.StudyDescription || orthancStudy.StudyDescription)}`,
    `Deskripsi seri: ${formatValue(metadata.SeriesDescription)}`,
    `Bagian tubuh: ${formatValue(metadata.BodyPartExamined)}`,
    `Jumlah instance: ${formatValue(study?.extracted?.totalInstances)}`,
    `Media: ${formatValue(mediaTypes)}`,
    `Jumlah gambar/frame dikirim ke AI: ${formatValue(study?.extracted?.sentImages)}`,
    `Ukuran citra: ${imageSize}`,
  ];

  if (viewerLine) {
    lines.push(viewerLine);
  }

  lines.push("", describeOnnxClassification(study?.extracted?.onnxResult || parsed.onnxResult));

  lines.push("");
  lines.push(
    `Batasan: ${reason}. Ringkasan ini dibuat dari metadata/konteks decode DICOM, bukan interpretasi visual citra. Validasi dokter/radiolog tetap diperlukan.`
  );

  return lines.join("\n");
}

function buildStructuredHybridBlock(dicomContext) {
  if (!dicomContext) {
    return "";
  }

  let parsed;
  try {
    parsed = JSON.parse(dicomContext);
  } catch {
    return "";
  }

  if (
    parsed.disambiguationRequired ||
    parsed.studiesFound === 0 ||
    parsed.source === "Orthanc study candidates"
  ) {
    return "";
  }

  const study = parsed.studies?.[0];
  if (!study) {
    return "";
  }

  const metadata = study.extracted?.studyMetadata || {};
  const orthancPatient = study.orthanc?.patientTags || {};
  const orthancStudy = study.orthanc?.studyTags || {};

  const patientName = normalizeDicomPersonName(
    metadata.PatientName || orthancPatient.PatientName || parsed.query?.patientName
  );
  const modality = metadata.Modality || orthancStudy.Modality || "-";
  const studyDate = metadata.StudyDate || orthancStudy.StudyDate || "-";
  const studyDesc = metadata.StudyDescription || orthancStudy.StudyDescription || "-";
  const patientId = metadata.PatientID || orthancPatient.PatientID || parsed.query?.patientId || "-";

  const lines = [
    `**Nama pasien:** ${formatValue(patientName)}`,
    `**Modalitas:** ${formatValue(modality)}`,
    `**Tanggal studi:** ${formatDicomDate(studyDate)}`,
    `**Deskripsi studi:** ${formatValue(studyDesc)}`,
    `**Nomor rekam medis:** ${formatValue(patientId)}`
  ];

  return lines.join("\n");
}

module.exports = {
  buildDicomMetadataFallbackResponse,
  buildFastDicomResponse,
  buildStructuredHybridBlock,
  buildStudyDisambiguationResponse,
};
