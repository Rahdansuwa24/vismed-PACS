const { describeOnnxClassification, classificationInstruction } = require("./onnxClassification");
const aiChat = require("./aiChatClient");
const {
  formatDicomDate,
  formatValue,
  hasInvalidResponseLanguage,
  normalizeDicomPersonName,
  postProcessAiResponse,
} = require("./aiResponse");

function buildStructuredBlockFromCallbackBody(body) {
  if (!body) {
    return "";
  }

  const decodedStudy = body.decodedStudy || {};
  const study = body.study || {};
  const metadata = study.metadata || decodedStudy.studyMetadata || {};

  const patientName = normalizeDicomPersonName(metadata.PatientName);
  const modality = metadata.Modality || "-";
  const studyDate = metadata.StudyDate || "-";
  const studyDesc = metadata.StudyDescription || "-";
  const patientId = metadata.PatientID || "-";

  const lines = [
    `**Nama pasien:** ${formatValue(patientName)}`,
    `**Modalitas:** ${formatValue(modality)}`,
    `**Tanggal studi:** ${formatDicomDate(studyDate)}`,
    `**Deskripsi studi:** ${formatValue(studyDesc)}`,
    `**Nomor rekam medis:** ${formatValue(patientId)}`
  ];

  return lines.join("\n");
}

function buildDicomAnalysisCallbackFallback(body, reason) {
  const decodedStudy = body?.decodedStudy || {};
  const study = body?.study || {};
  const metadata = study.metadata || decodedStudy.studyMetadata || {};
  const mediaCount = [
    ...(Array.isArray(body?.images) ? body.images : []),
    ...(Array.isArray(body?.frames) ? body.frames : []),
  ].length;

  const lines = [
    "Berikut ringkasan pemeriksaan berdasarkan metadata DICOM yang dikirim oleh service VM.",
    `ID pasien: ${formatValue(metadata.PatientID)}`,
    `Nama pasien: ${formatValue(normalizeDicomPersonName(metadata.PatientName))}`,
    `Tanggal studi: ${formatDicomDate(metadata.StudyDate)}`,
    `Modalitas: ${formatValue(metadata.Modality)}`,
    `Deskripsi studi: ${formatValue(metadata.StudyDescription)}`,
    `Deskripsi seri: ${formatValue(metadata.SeriesDescription)}`,
    `Bagian tubuh: ${formatValue(metadata.BodyPartExamined)}`,
    `Jumlah instance: ${formatValue(study.totalInstances || decodedStudy.totalInstances)}`,
    `Jumlah sample instance: ${formatValue(study.sampledInstances || decodedStudy.sampledInstances)}`,
    `Jumlah media/frame dikirim: ${formatValue(mediaCount)}`,
  ];

  lines.push("", describeOnnxClassification(body.onnxResult || decodedStudy.onnxResult || study.onnxResult || body.findings));

  lines.push(`Batasan: ${reason}. Ringkasan ini menggunakan metadata dan hasil klasifikasi yang tersedia. Interpretasi citra memerlukan validasi radiolog.`);

  return lines.join("\n");
}

function buildDicomAnalysisCallbackMessages(body) {
  const prompt = body?.prompt || body?.question || body?.message || "";
  const context =
    body?.contextText ||
    body?.context ||
    body?.dicomContext ||
    body?.metadata ||
    body?.analysisContext ||
    "";
  const mediaCount = [
    ...(Array.isArray(body?.images) ? body.images : []),
    ...(Array.isArray(body?.frames) ? body.frames : []),
  ].length;

  const onnxResult = body.onnxResult || body.decodedStudy?.onnxResult || body.study?.onnxResult || body.findings;
  const contextStr = typeof context === "string" ? context : "";

  const systemLines = [
    "Kamu adalah AI medis multimodal. Tugasmu adalah menganalisis citra medis DICOM yang dilampirkan secara visual.",
    "Jawab dalam Bahasa Indonesia yang klinis, mendalam, dan informatif.",
    "",
  ];

  if (mediaCount > 0) {
    systemLines.push(
      `INSTRUKSI UTAMA: ${mediaCount} gambar/frame DICOM telah dilampirkan sebagai input visual.`,
      "Lakukan analisis visual secara langsung terhadap gambar tersebut.",
      "Deskripsikan apa yang kamu LIHAT: struktur anatomi, densitas, kelainan morfologi, distribusi jaringan.",
      "JANGAN hanya mengulangi hasil klasifikasi otomatis — itulah analisis model lain, bukan analisis visualmu.",
      ""
    );
  } else {
    systemLines.push(
      "PERINGATAN: Tidak ada gambar yang dilampirkan.",
      "Jawab hanya berdasarkan metadata DICOM dan catatan model klasifikasi di bawah.",
      "Sampaikan kepada pembaca bahwa tidak ada analisis visual yang dilakukan.",
      ""
    );
  }

  systemLines.push(
    "FORMAT JAWABAN:",
    "JANGAN menulis ulang metadata pasien (Nama pasien, ID, Modalitas, Tanggal, dll.) di awal jawaban Anda. Bagian ini sudah diisi oleh sistem secara terpisah.",
    "1. **Temuan Visual** — Deskripsikan apa yang terlihat pada citra: organ, tekstur, densitas, area abnormal.",
    "2. **Interpretasi Klinis** — Kaitkan temuan visual dengan kemungkinan kondisi medis.",
    "3. **Catatan Model Klasifikasi** — Sebutkan secara singkat apa yang model otomatis deteksi (gunakan teks di bawah), dan apakah selaras dengan temuan visual.",
    "4. **Batasan & Rekomendasi** — Sampaikan keterbatasan analisis dan anjurkan validasi dokter/radiolog.",
    "",
    "LARANGAN KERAS:",
    "- DILARANG menulis ulang metadata pasien (seperti Nama pasien, ID, Modalitas, Tanggal, dll.) di awal jawaban Anda.",
    classificationInstruction,
    "- DILARANG menyebut nama file teknis (ct_chest_0.dcm, dll).",
    "- DILARANG menjadikan catatan model klasifikasi sebagai satu-satunya dasar jawaban."
  );

  const userLines = [
    "INFO STUDI (metadata DICOM):",
    contextStr || "Tidak tersedia.",
    "",
    "CATATAN MODEL KLASIFIKASI OTOMATIS (hanya referensi — bukan analisis visual):",
    describeOnnxClassification(onnxResult),
    "",
    "PERTANYAAN:",
    prompt || "Analisis hasil pemeriksaan ini secara komprehensif."
  ];

  const images = [...(Array.isArray(body.images) ? body.images : []),
    ...(Array.isArray(body.frames) ? body.frames : [])]
    .map(image => typeof image === "string" ? image : image?.data)
    .filter(Boolean);
  return [
    { role: "system", content: systemLines.join("\n") },
    aiChat.mediaMessage("user", userLines.join("\n"), images),
  ];
}

async function analyzeDicom(body) {
  const messages = buildDicomAnalysisCallbackMessages(body);
  const imagesCount = [
    ...(Array.isArray(body.images) ? body.images : []),
    ...(Array.isArray(body.frames) ? body.frames : []),
  ].length;
  console.log(`[handleDicomAnalysisCallback] Images forwarded to LLM: ${imagesCount}`);

  const { text } = await aiChat.complete(messages);
  let responseText = postProcessAiResponse(
    text,
    body.prompt || "",
    []
  );
  let languageFallbackUsed = false;

  if (hasInvalidResponseLanguage(responseText)) {
    responseText = buildDicomAnalysisCallbackFallback(
      body,
      "Jawaban model tidak digunakan karena bahasa output tidak sesuai"
    );
    languageFallbackUsed = true;
  } else {
    const structuredBlock = buildStructuredBlockFromCallbackBody(body);
    if (structuredBlock) {
      responseText = `${structuredBlock}\n\n**Analisis & Penjelasan Klinis:**\n${responseText}`;
    }
  }

  return {
    response: responseText,
    skipDicomContext: true,
    languageFallbackUsed,
    imagesProcessed: imagesCount,
    source: "vismed-dicom-analysis-callback",
  };
}

module.exports = {
  analyzeDicom,
};
