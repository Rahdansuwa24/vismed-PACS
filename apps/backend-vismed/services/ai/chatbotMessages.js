const { describeOnnxClassification, classificationInstruction } = require("./onnxClassification");
const aiChat = require("./aiChatClient");
const { formatDicomDate, normalizeDicomPersonName } = require("./aiResponse");

function detectAnswerLevel(prompt) {
  const text = String(prompt || "").toLowerCase();

  if (
    /simpul|kesimpulan|ringkas|rangkuman|resume|ikhtisar|impression|summary|hasil\s+pemeriksaan/i.test(
      text
    )
  ) {
    return {
      name: "Menyimpulkan data",
      instruction:
        "Buat kesimpulan lengkap dan deskriptif berdasarkan data yang tersedia. Jelaskan implikasi klinis dari temuan secara ramah pengguna. Bedakan fakta dari interpretasi. Jika data hanya metadata Orthanc, simpulkan secara administratif dan jangan membuat diagnosis klinis.",
    };
  }

  if (
    /analisis|analisa|menganalisis|menganalisa|interpretasi|evaluasi|temuan|review|nilai|bandingkan|assessment/i.test(
      text
    )
  ) {
    return {
      name: "Menganalisis data",
      instruction:
        "Analisis hubungan antar-data yang tersedia secara mendalam, misalnya identitas pasien, modalitas, tanggal studi, deskripsi studi, dan ketersediaan tautan viewer. Jelaskan relevansi dan makna klinis dari setiap temuan secara detail dan edukatif. Jangan menyimpulkan temuan radiologi atau diagnosis jika citra/laporan klinis tidak ada di konteks.",
    };
  }

  return {
    name: "Membacakan data",
    instruction:
      "Bacakan data objektif yang tersedia saja. Jangan menambah interpretasi, diagnosis, atau informasi di luar konteks.",
  };
}

function formatDicomContextToReadableString(dicomContext) {
  try {
    const parsed = typeof dicomContext === "string" ? JSON.parse(dicomContext) : dicomContext;
    if (!parsed || !parsed.studiesFound) {
      return "Data pemeriksaan tidak tersedia di PACS.";
    }

    const lines = [];
    const study = parsed.studies?.[0];
    if (study) {
      const meta = study.extracted?.studyMetadata || study.orthanc?.studyTags || {};
      const pat = study.orthanc?.patientTags || {};

      lines.push("=== RINGKASAN DATA MEDIS ===");
      lines.push(`Nama Pasien: ${normalizeDicomPersonName(meta.PatientName || pat.PatientName)}`);
      lines.push(`ID Pasien: ${meta.PatientID || pat.PatientID || "-"}`);
      lines.push(`Jenis Kelamin: ${meta.PatientSex || pat.PatientSex || "-"}`);
      lines.push(`Tanggal Studi: ${meta.StudyDate ? formatDicomDate(meta.StudyDate) : (pat.StudyDate ? formatDicomDate(pat.StudyDate) : "-")}`);
      lines.push(`Deskripsi Studi: ${meta.StudyDescription || pat.StudyDescription || "-"}`);
      lines.push(`Modalitas: ${meta.Modality || pat.Modality || "-"}`);
      lines.push(`Bagian Tubuh: ${meta.BodyPartExamined || meta.BodyPart || "-"}`);
      lines.push(`Jumlah Gambar/Instance: ${study.extracted?.totalInstances || study.orthanc?.seriesCount || 0}`);

      const onnx = study.extracted?.onnxResult || parsed.onnxResult;
      if (onnx) lines.push("", describeOnnxClassification(onnx));
    }
    return lines.join("\n");
  } catch (e) {
    return typeof dicomContext === "string" ? dicomContext : JSON.stringify(dicomContext);
  }
}

function buildChatbotMessages(
  prompt,
  dicomContext,
  conversationHistory = [],
  chatbotImages = [],
  answerLevel,
  suppliedOnnxResult
) {
  const ansLvl = answerLevel || detectAnswerLevel(prompt);

  let systemPrompt = "";
  let userPrompt = "";

  if (!dicomContext) {
    systemPrompt = [
      "Kamu adalah asisten medis untuk sistem PACS VisMed.",
      "Jawab dalam bahasa Indonesia yang baik, jelas, dan sesuai EYD/PUEBI.",
      "Jangan mengarang data pasien, hasil pemeriksaan, diagnosis, atau rekomendasi klinis.",
      "Jika user meminta data PACS/Orthanc tetapi konteks tidak tersedia, minta patient ID atau nama pasien yang spesifik.",
      "Jika pertanyaan bersifat medis, jelaskan bahwa jawaban AI bersifat pendukung dan bukan pengganti dokter/radiolog."
    ].join("\n");

    userPrompt = [
      "PERTANYAAN USER:",
      prompt
    ].join("\n");
  } else {
    const readableDicomContext = formatDicomContextToReadableString(dicomContext);

    systemPrompt = [
      "Kamu adalah asisten medis untuk sistem PACS VisMed.",
      "Gunakan hanya DATA DICOM/ORTHANC yang diberikan di pesan user sebagai sumber jawaban.",
      "Jawab dalam bahasa Indonesia yang baik, jelas, informatif, dan sesuai EYD/PUEBI. Berikan penjelasan medis/klinis yang deskriptif dan edukatif, hindari jawaban yang terlalu pendek.",
      `Tingkat jawaban: ${ansLvl.name}.`,
      ansLvl.instruction,
      "",
      "ATURAN WAJIB:",
      "1. JANGAN menulis ulang tabel metadata pasien (Nama pasien, Modalitas, Tanggal studi, Deskripsi studi, Nomor rekam medis) di awal jawaban Anda. Bagian ini sudah dibuat secara otomatis oleh sistem. Langsung saja berikan analisis Anda.",
      "2. Jangan mengarang data pasien, study, series, temuan klinis, diagnosis, atau tindakan medis yang tidak ada di konteks.",
      "3. Jika suatu informasi tidak ada di konteks, tulis bahwa data tersebut tidak tersedia.",
      "4. Ubah format nama DICOM yang memakai tanda ^ menjadi nama manusiawi, misalnya byan^sujatmiko^kuncoro menjadi Byan Sujatmiko Kuncoro.",
      "5. Jangan tampilkan JSON mentah, struktur object, array, key-value teknis, atau raw response kepada user.",
      "6. Jika perlu menyebut data, ubah menjadi kalimat atau daftar poin sederhana.",
      "7. Gunakan istilah baku: pasien, studi, modalitas, tanggal studi, deskripsi studi, dan nomor rekam medis.",
      "8. Jika gambar/frame medis dilampirkan secara visual (sebagai input vision), gunakan kemampuan vision Anda untuk menganalisisnya secara visual bersama dengan data teks yang tersedia. Jika tidak ada gambar medis terlampir dan konteks hanya berisi metadata, nyatakan batasannya dengan sopan.",
      "8a. Jika konteks berisi hasil ekstraksi DICOM seperti StudyDescription, Modality, BodyPartExamined, ukuran citra, frame/video, atau metadata instance, gunakan data itu untuk membuat kesimpulan administratif/teknis yang relevan tanpa mengarang temuan klinis.",
      "8b. Jelaskan status klasifikasi otomatis dan label kandidat yang tersedia.",
      "9. Jika user meminta gambar, image, viewer, atau menampilkan study, berikan tautan OHIF Viewer dari ohifViewerLinks.",
      "10. Tulis URL OHIF sebagai URL lengkap biasa, bukan format Markdown.",
      "11. Jangan gunakan ohifviewer.herokuapp.com atau parameter ?study=. Gunakan hanya viewerUrl dari ohifViewerLinks.",
      "12. Jangan tampilkan UID teknis, JSON key, atau identifier internal kecuali user secara eksplisit meminta UID, detail teknis, atau tautan viewer.",
      "13. Jangan membuat bagian 'Deskripsi:' yang berisi JSON atau object. Jika ada deskripsi studi, tulis sebagai kalimat biasa.",
      "14. DETEKSI MISMATCH MODALITAS (SANGAT PENTING): Sebutkan ketidaksesuaian modalitas hanya jika status klasifikasi menyatakannya secara eksplisit.",
      classificationInstruction,
      "",
      "FORMAT JAWABAN:",
      "- Mulai dengan satu kalimat pembuka yang natural.",
      "- JANGAN menulis ulang metadata pasien baris-demi-baris dengan format 'Label: nilai' di awal jawaban Anda. Mulailah langsung dengan analisis klinis.",
      "- Untuk temuan AI Vision, JANGAN ditulis sebagai format 'Label: nilai%' baris demi baris secara kaku. Tulis dalam bentuk paragraf atau penjelasan klinis yang mengalir dan TANPA angka persentase.",
      "- Jangan menyebut nama file DICOM teknis seperti 'ct_chest_0.dcm'. Gunakan sebutan umum seperti 'citra CT scan dada' atau 'citra rontgen'.",
      "- Untuk tingkat 'Menganalisis data' or 'Menyimpulkan data', tambahkan bagian '**Kesimpulan**' berupa analisis akhir/ringkasan klinis yang utuh dan bagian '**Batasan**' di akhir jawaban.",
      "- Jangan menyebut 'berdasarkan JSON' or 'berdasarkan raw response'."
    ].join("\n");

    userPrompt = [
      "DATA DICOM/ORTHANC:",
      readableDicomContext,
      "",
      "PERTANYAAN USER:",
      prompt
    ].join("\n");
  }

  if (suppliedOnnxResult) {
    systemPrompt += "\n" + classificationInstruction;
    userPrompt += "\n\n" + describeOnnxClassification(suppliedOnnxResult);
  }

  const messages = [
    {
      role: "system",
      content: systemPrompt
    }
  ];

  messages.push(...conversationHistory);

  messages.push(aiChat.mediaMessage("user", userPrompt, chatbotImages));

  return messages;
}

module.exports = {
  buildChatbotMessages,
  detectAnswerLevel,
};
