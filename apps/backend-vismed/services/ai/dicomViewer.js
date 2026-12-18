const { trimTrailingSlash } = require("../../config/env");

const PACS_URL = trimTrailingSlash(process.env.PACS_URL);
const OHIF_VIEWER_URL = (() => {
  const raw = process.env.OHIF_VIEWER_URL || (PACS_URL ? `${PACS_URL}/ohif/viewer` : "");
  const normalized = trimTrailingSlash(raw);
  if (raw.endsWith("/") && !normalized.endsWith("/")) {
    return normalized + "/";
  }
  return normalized;
})();

function buildOhifViewerUrl(studyInstanceUid) {
  if (!OHIF_VIEWER_URL || !studyInstanceUid) {
    return undefined;
  }

  const separator = OHIF_VIEWER_URL.includes("?") ? "&" : "?";
  return `${OHIF_VIEWER_URL}${separator}StudyInstanceUIDs=${encodeURIComponent(
    studyInstanceUid
  )}`;
}

function addStudyInstanceUidValue(value, result) {
  if (!value) {
    return;
  }

  if (typeof value === "string") {
    result.add(value);
    return;
  }

  if (Array.isArray(value)) {
    value.forEach((item) => addStudyInstanceUidValue(item, result));
    return;
  }

  if (typeof value === "object") {
    addStudyInstanceUidValue(value.Value, result);
    addStudyInstanceUidValue(value.value, result);
  }
}

function collectStudyInstanceUids(value, result = new Set()) {
  if (!value || typeof value !== "object") {
    return result;
  }

  if (Array.isArray(value)) {
    value.forEach((item) => collectStudyInstanceUids(item, result));
    return result;
  }

  Object.entries(value).forEach(([key, item]) => {
    const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, "");

    if (
      normalizedKey === "studyinstanceuid" ||
      normalizedKey === "0020000d"
    ) {
      addStudyInstanceUidValue(item, result);
      return;
    }

    collectStudyInstanceUids(item, result);
  });

  return result;
}

function collectStudyInstanceUidsFromText(text) {
  const matches = String(text || "").match(/\b1(?:\.\d+){5,}\b/g);
  return matches ? new Set(matches) : new Set();
}

function buildOhifViewerLinks(studies) {
  return Array.from(collectStudyInstanceUids(studies))
    .map((studyInstanceUid) => ({
      studyInstanceUid,
      viewerUrl: buildOhifViewerUrl(studyInstanceUid),
    }))
    .filter((item) => item.viewerUrl);
}

function isViewerRequest(prompt) {
  return /gambar|image|citra|viewer|ohif|tampil|tampilkan|buka|study\s*instance|study/i.test(
    prompt
  );
}

function isTechnicalDetailRequest(prompt) {
  return /uid|study\s*instance|series\s*instance|sop\s*instance|metadata|tag\s*dicom|detail\s*teknis|identifier/i.test(
    prompt
  );
}

function extractOhifViewerLinksFromContext(dicomContext) {
  try {
    const parsed = JSON.parse(dicomContext);
    const links = Array.isArray(parsed.ohifViewerLinks)
      ? parsed.ohifViewerLinks
      : [];

    if (links.length) {
      return links;
    }

    return buildOhifViewerLinks(parsed.studies);
  } catch {
    return [];
  }
}

function getViewerLinks(prompt, responseText, dicomContext) {
  const linksByUid = new Map();

  extractOhifViewerLinksFromContext(dicomContext).forEach((link) => {
    if (link.studyInstanceUid && link.viewerUrl) {
      linksByUid.set(link.studyInstanceUid, link);
    }
  });

  collectStudyInstanceUidsFromText(`${prompt}\n${responseText}`).forEach(
    (studyInstanceUid) => {
      const viewerUrl = buildOhifViewerUrl(studyInstanceUid);

      if (viewerUrl) {
        linksByUid.set(studyInstanceUid, { studyInstanceUid, viewerUrl });
      }
    }
  );

  return Array.from(linksByUid.values());
}

function appendViewerLinksIfNeeded(prompt, responseText, dicomContext) {
  if (!dicomContext || !isViewerRequest(prompt)) {
    return responseText;
  }

  const cleanedResponseText = responseText.replace(
    /https?:\/\/\s*viewerUrl[^\n]*/gi,
    "URL OHIF Viewer akan ditampilkan di bawah."
  );
  const links = getViewerLinks(prompt, cleanedResponseText, dicomContext);

  if (!links.length) {
    return cleanedResponseText;
  }

  const missingLinks = links.filter(
    ({ viewerUrl }) => viewerUrl && !cleanedResponseText.includes(viewerUrl)
  );

  if (!missingLinks.length) {
    return responseText;
  }

  return [
    cleanedResponseText.trim(),
    "",
    "Link OHIF Viewer:",
    ...missingLinks.map(({ viewerUrl }) => `- ${viewerUrl}`),
  ].join("\n");
}

module.exports = {
  appendViewerLinksIfNeeded,
  buildOhifViewerLinks,
  getViewerLinks,
  isTechnicalDetailRequest,
  isViewerRequest,
};
