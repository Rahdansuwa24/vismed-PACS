const { isTechnicalDetailRequest } = require("./dicomViewer");

function toTitleCase(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function normalizeDicomPersonName(value) {
  return String(value || "")
    .split("^")
    .map((part) => part.trim())
    .filter(Boolean)
    .map(toTitleCase)
    .join(" ");
}

function normalizeUrlForComparison(url) {
  return String(url || "").replace(/[).,;!?]+$/g, "");
}

function removeUnauthorizedUrls(responseText, allowedUrls) {
  const allowed = new Set(allowedUrls.map(normalizeUrlForComparison));

  return String(responseText || "")
    .split("\n")
    .filter((line) => {
      const urls = line.match(/https?:\/\/[^\s)]+/gi) || [];
      return urls.every((url) => allowed.has(normalizeUrlForComparison(url)));
    })
    .join("\n");
}

function removeTechnicalUidLines(responseText, prompt) {
  if (isTechnicalDetailRequest(prompt)) {
    return responseText;
  }

  return String(responseText || "")
    .split("\n")
    .filter(
      (line) =>
        !/\b(?:study|series|sop)?\s*instance\s*uid\b|\buid\b/i.test(line)
    )
    .join("\n");
}

function removeUnavailableTechnicalLines(responseText, prompt) {
  if (isTechnicalDetailRequest(prompt)) {
    return responseText;
  }

  return String(responseText || "")
    .split("\n")
    .filter(
      (line) =>
        !/(?:study\s*id|studyid|id\s*studi)\s*:?(\s*|-|tidak\s*tersedia|\(tidak\s*tersedia\))?$/i.test(
          line.trim()
        )
    )
    .join("\n");
}

function polishIndonesianMedicalTerms(responseText) {
  // Extract URLs to avoid translating them (e.g. StudyInstanceUIDs -> UID Studis)
  const urls = [];
  let text = String(responseText || "").replace(/(https?:\/\/[^\s)]+)/gi, (match) => {
    urls.push(match);
    return `___URL_PLACEHOLDER_${urls.length - 1}___`;
  });

  text = text
    .replace(/```+/g, "")
    .replace(/^Tentu,\s*/i, "")
    .replace(/^\s*[*-]\s+/gm, "");

  // 1. Specific phrases (case-insensitive) to prevent partial/weird translations like "Studi Date"
  const phrases = [
    { regex: /study\s*date/gi, replacement: "Tanggal studi" },
    { regex: /study\s*time/gi, replacement: "Waktu studi" },
    { regex: /study\s*description/gi, replacement: "Deskripsi studi" },
    { regex: /study\s*instance\s*uid/gi, replacement: "UID Studi" },
    { regex: /study\s*id/gi, replacement: "ID studi" },
    { regex: /series\s*description/gi, replacement: "Deskripsi seri" },
    { regex: /series\s*instance\s*uid/gi, replacement: "UID Seri" },
    { regex: /patient\s*name/gi, replacement: "Nama pasien" },
    { regex: /patient\s*id/gi, replacement: "ID pasien" },
    { regex: /patient\s*sex/gi, replacement: "Jenis kelamin" },
    { regex: /patient\s*birth\s*date/gi, replacement: "Tanggal lahir pasien" },
    { regex: /patient\s*birthdate/gi, replacement: "Tanggal lahir pasien" },
    { regex: /body\s*part\s*examined/gi, replacement: "Bagian tubuh" },
    { regex: /body\s*part/gi, replacement: "Bagian tubuh" },
    { regex: /pixel\s*spacing/gi, replacement: "Jarak piksel" },
    { regex: /photometric\s*interpretation/gi, replacement: "Interpretasi fotometrik" },
    { regex: /transfer\s*syntax\s*uid/gi, replacement: "UID Transfer Syntax" },
    { regex: /sop\s*instance\s*uid/gi, replacement: "UID SOP Instance" },
    { regex: /number\s*of\s*frames/gi, replacement: "Jumlah frame" },
    { regex: /total\s*instances/gi, replacement: "Jumlah instance" },
    { regex: /sent\s*images/gi, replacement: "Jumlah gambar dikirim" },
    { regex: /media\s*type/gi, replacement: "Tipe media" },
    { regex: /sample\s*instance\s*metadata/gi, replacement: "Metadata sampel instance" },
    { regex: /image\s*size/gi, replacement: "Ukuran citra" },
    { regex: /Nama Pasien/g, replacement: "Nama pasien" },
    { regex: /ID Pasien/g, replacement: "ID pasien" },
    { regex: /Nomor Rekam Medis/g, replacement: "Nomor rekam medis" },
    { regex: /Tanggal Studi/g, replacement: "Tanggal studi" },
    { regex: /Deskripsi Studi/g, replacement: "Deskripsi studi" },
    { regex: /Jumlah seri terkait Studi/g, replacement: "Jumlah seri terkait" },
    { regex: /Jumlah instance terkait Studi/g, replacement: "Jumlah instance terkait" },
    { regex: /Jumlah Seri Terkait/g, replacement: "Jumlah seri terkait" },
    { regex: /Jumlah Instance Terkait/g, replacement: "Jumlah instance terkait" }
  ];

  phrases.forEach(({ regex, replacement }) => {
    text = text.replace(regex, replacement);
  });

  // 2. Single words (case-insensitive)
  text = text
    .replace(/\bModality\b/gi, "Modalitas")
    .replace(/\bRows\b/gi, "Baris")
    .replace(/\bColumns\b/gi, "Kolom")
    .replace(/\bPatient\b/gi, "Pasien")
    .replace(/\bStudy\b/gi, "Studi")
    .replace(/\bSeries\b/gi, "Seri")
    .replace(/\bInstance\b/gi, "Instance");

  // 3. DICOM date formatting supporting both 19xx and 20xx
  text = text.replace(
    /\b((?:19|20)\d{2})(\d{2})(\d{2})\b/g,
    (_, year, month, day) => `${year}-${month}-${day}`
  );

  // Restore URLs
  urls.forEach((url, idx) => {
    text = text.replace(`___URL_PLACEHOLDER_${idx}___`, url);
  });

  return text;
}

function removeEmptyLabelLines(responseText) {
  return String(responseText || "")
    .split("\n")
    .filter((line) => !/^\s*(?:\*\*)?(?:id\s*studi|studi\s*id)(?:\*\*)?\s*:\s*$/i.test(line))
    .join("\n");
}

function removeRawJsonSections(responseText) {
  const lines = String(responseText || "").split("\n");
  const cleanedLines = [];

  for (let index = 0; index < lines.length; index += 1) {
    const currentLine = lines[index].trim();
    const nextLine = lines[index + 1]?.trim();
    const secondNextLine = lines[index + 2]?.trim();
    let jsonStartIndex = -1;

    if (/^deskripsi\s*:$/i.test(currentLine) && /^json$/i.test(nextLine) && secondNextLine === "{") {
      jsonStartIndex = index + 2;
    } else if (/^deskripsi\s*:$/i.test(currentLine) && nextLine === "{") {
      jsonStartIndex = index + 1;
    } else if (/^json$/i.test(currentLine) && nextLine === "{") {
      jsonStartIndex = index + 1;
    } else if (currentLine === "{") {
      jsonStartIndex = index;
    }

    if (jsonStartIndex === -1) {
      cleanedLines.push(lines[index]);
      continue;
    }

    let braceDepth = 0;
    index = jsonStartIndex;

    for (; index < lines.length; index += 1) {
      const line = lines[index];
      braceDepth += (line.match(/{/g) || []).length;
      braceDepth -= (line.match(/}/g) || []).length;

      if (braceDepth <= 0 && line.includes("}")) {
        break;
      }
    }
  }

  return cleanedLines.join("\n");
}

function removeStandaloneJsonMarkers(responseText) {
  return String(responseText || "")
    .split("\n")
    .filter((line) => !/^\s*json\s*$/i.test(line))
    .join("\n");
}

function removeEmptySectionHeadings(responseText) {
  const lines = String(responseText || "").split("\n");
  const sectionRegex = /^\s*(?:\*\*)?(?:analisis|kesimpulan|batasan|temuan|catatan)(?:\*\*)?\s*:\s*$/i;
  const sectionStartRegex = /^\s*(?:\*\*)?(?:analisis|kesimpulan|batasan|temuan|catatan)(?:\*\*)?\s*:/i;

  return lines
    .filter((line, index) => {
      if (!sectionRegex.test(line)) {
        return true;
      }

      const nextMeaningfulLine = lines
        .slice(index + 1)
        .find((item) => item.trim());

      return Boolean(nextMeaningfulLine) && !sectionStartRegex.test(nextMeaningfulLine);
    })
    .join("\n");
}

function normalizeLabelName(line) {
  const match = String(line || "").match(/^\s*(?:\*\*)?([^:*]+?)(?:\*\*)?\s*:/);
  return match?.[1]?.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function removeRepeatedLabelLines(responseText) {
  const seenLabels = new Set();

  return String(responseText || "")
    .split("\n")
    .filter((line) => {
      const label = normalizeLabelName(line);

      if (!label) {
        return true;
      }

      if (seenLabels.has(label)) {
        return false;
      }

      seenLabels.add(label);
      return true;
    })
    .join("\n");
}

function capitalizeFirstLetter(responseText) {
  return String(responseText || "").replace(/^(\s*)([a-z])/, (_, space, letter) =>
    `${space}${letter.toUpperCase()}`
  );
}

function formatValue(value) {
  if (Array.isArray(value)) {
    return value
      .filter(Boolean)
      .map((item) =>
        typeof item === "object" ? JSON.stringify(item) : String(item)
      )
      .join(" x ");
  }

  if (value && typeof value === "object") {
    return JSON.stringify(value);
  }

  return value === undefined || value === null || value === "" ? "-" : value;
}

function formatDicomDate(value) {
  const text = String(value || "");
  const match = text.match(/^(20\d{2}|19\d{2})(\d{2})(\d{2})$/);

  if (!match) {
    return formatValue(value);
  }

  return `${match[1]}-${match[2]}-${match[3]}`;
}

function getNonLatinLetterRatio(responseText) {
  const letters = Array.from(String(responseText || "").matchAll(/\p{L}/gu), (match) => match[0]);

  if (letters.length < 20) {
    return 0;
  }

  const latinLetters = letters.filter((letter) =>
    /\p{Script=Latin}/u.test(letter)
  ).length;

  return (letters.length - latinLetters) / letters.length;
}

function hasInvalidResponseLanguage(responseText) {
  const text = String(responseText || "");
  const lowerText = text.toLowerCase();
  const letterText = Array.from(text.matchAll(/\p{L}/gu), (match) => match[0])
    .join("")
    .toLowerCase();

  if (!letterText || letterText.length < 12 || /^json+$/.test(letterText)) {
    return true;
  }

  if (
    /<unused\d+>|<\/?thought\b|thinking process|understand the goal|extract the viewer url|desired analysis|provided json data|propelling_analysis|for_user_query|_analysis_of_/i.test(
      text
    )
  ) {
    return true;
  }

  if (
    /[\p{Script=Arabic}\p{Script=Greek}\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Cyrillic}\p{Script=Kannada}\p{Script=Devanagari}\p{Script=Telugu}\p{Script=Tamil}\p{Script=Thai}\p{Script=Bengali}\p{Script=Malayalam}\p{Script=Gujarati}\p{Script=Gurmukhi}\p{Script=Oriya}]/u.test(
      text
    )
  ) {
    return true;
  }

  if (getNonLatinLetterRatio(text) > 0.15) {
    return true;
  }

  // Count common English stop words that are not used in Indonesian
  const englishStopWords = [
    /\bthe\b/i,
    /\bof\b/i,
    /\band\b/i,
    /\bis\b/i,
    /\bfor\b/i,
    /\bthis\b/i,
    /\bwith\b/i,
    /\bin\b/i,
    /\bto\b/i,
    /\bby\b/i,
    /\bon\b/i,
    /\bat\b/i,
    /\bfrom\b/i,
    /\babout\b/i,
    /\bclinical\b/i,
    /\btrials?\b/i,
    /\bdiscusses\b/i,
    /\bcovers\b/i,
    /\bincludes\b/i,
  ];

  const englishMarkersCount = englishStopWords.filter((regex) => regex.test(text)).length;

  const englishMarkers = [
    "here's",
    "the user wants",
    "based on the provided",
    "should include",
    "array contains",
    "thinking process",
    "the goal",
    "extract",
    "desired analysis",
    "provided json",
  ].filter((marker) => lowerText.includes(marker)).length + englishMarkersCount;

  const indonesianMarkers = [
    "pasien",
    "pemeriksaan",
    "studi",
    "tanggal",
    "modalitas",
    "deskripsi",
    "batasan",
    "ringkasan",
    "dokter",
    "radiolog",
    "berdasarkan",
    "adalah",
    "untuk",
    "dengan",
    "pada",
    "dari",
    "yang",
    "tidak",
    "ditemukan",
    "tersedia",
  ].filter((marker) => lowerText.includes(marker)).length;

  if (text.length > 40 && indonesianMarkers === 0) {
    return true;
  }

  return englishMarkers >= 12 && englishMarkers > indonesianMarkers * 2.0;
}

function postProcessAiResponse(responseText, prompt, viewerLinks) {
  const allowedViewerUrls = viewerLinks.map((link) => link.viewerUrl);

  const cleaned = capitalizeFirstLetter(
    removeRepeatedLabelLines(
      removeEmptySectionHeadings(
        removeEmptyLabelLines(
          polishIndonesianMedicalTerms(
            removeStandaloneJsonMarkers(
              removeRawJsonSections(
                removeUnavailableTechnicalLines(
                  removeTechnicalUidLines(
                    removeUnauthorizedUrls(responseText, allowedViewerUrls),
                    prompt
                  ),
                  prompt
                ),
              )
            )
          )
        )
      )
    )
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return cleaned;
}

module.exports = {
  formatDicomDate,
  formatValue,
  hasInvalidResponseLanguage,
  normalizeDicomPersonName,
  postProcessAiResponse,
};
