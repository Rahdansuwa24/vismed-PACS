function describeOnnxClassification(result) {
  if (result?.status === "domain_mismatch") {
    return "Jenis citra tidak sesuai dengan model klasifikasi yang digunakan.";
  }
  if (result?.status === "model_not_configured") {
    return "Model klasifikasi otomatis belum dikonfigurasi untuk jenis pemeriksaan ini.";
  }
  if (result?.status !== "ok") return "Hasil klasifikasi otomatis tidak tersedia.";

  const files = Array.isArray(result.analyzedFiles) ? result.analyzedFiles : [];
  const labels = new Set();
  for (const file of files) {
    if (!Array.isArray(file?.findings)) continue;
    for (const finding of file.findings) {
      const label = finding?.label;
      if (typeof label === "string" && label.trim()) labels.add(label.trim());
    }
  }
  return labels.size
    ? "Label kandidat dari model klasifikasi otomatis (perlu peninjauan): " + [...labels].join(", ")
    : "Model klasifikasi otomatis tidak mengembalikan label kandidat.";
}

const classificationInstruction =
  "Jelaskan hasil klasifikasi otomatis dalam bahasa Indonesia yang mengalir. Sajikan label sebagai kandidat untuk ditinjau. Hindari menyebut skor, mengarang tingkat kepastian atau keparahan, dan menyimpulkan kondisi normal dari hasil yang kosong. Pisahkan catatan klasifikasi dari pengamatan visual.";

module.exports = { describeOnnxClassification, classificationInstruction };
