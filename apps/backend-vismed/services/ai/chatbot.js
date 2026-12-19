const aiChat = require("./aiChatClient");
const { hasInvalidResponseLanguage, normalizeDicomPersonName, postProcessAiResponse } = require("./aiResponse");
const { appendViewerLinksIfNeeded, getViewerLinks, isViewerRequest } = require("./dicomViewer");
const { extractDicomQuery, fetchStudyImages, resolveChatContext } = require("./dicomContext");
const { buildChatbotMessages, detectAnswerLevel } = require("./chatbotMessages");
const {
  buildDicomMetadataFallbackResponse,
  buildFastDicomResponse,
  buildStructuredHybridBlock,
  buildStudyDisambiguationResponse,
} = require("./chatbotReplies");

function filterStudyHistory(prompt, conversationHistory) {
  // Filter out transient disambiguation interactions to prevent LLM confusion/parroting
  const filteredHistory = [];
  for (let i = 0; i < conversationHistory.length; i++) {
    const msg = conversationHistory[i];
    if (
      msg &&
      msg.role === "assistant" &&
      (String(msg.content).includes("Saya menemukan lebih dari satu studi") ||
        String(msg.content).includes("Silakan pilih salah satu pemeriksaan"))
    ) {
      // Remove the preceding user query that triggered the disambiguation
      if (filteredHistory.length > 0 && filteredHistory[filteredHistory.length - 1].role === "user") {
        filteredHistory.pop();
      }
      continue;
    }
    filteredHistory.push(msg);
  }
  conversationHistory = filteredHistory;

  // Detect study/patient switch and clear history to avoid cross-study model distraction/parroting
  const currentQuery = extractDicomQuery(prompt);
  if (currentQuery.orthancStudyId || currentQuery.studyInstanceUid || currentQuery.patientId || currentQuery.patientName) {
    let hasDifferentStudyInHistory = false;
    for (const msg of conversationHistory) {
      if (msg && msg.role === "user" && msg.content) {
        const histQuery = extractDicomQuery(msg.content);
        const isDifferent =
          (currentQuery.orthancStudyId && histQuery.orthancStudyId && currentQuery.orthancStudyId !== histQuery.orthancStudyId) ||
          (currentQuery.studyInstanceUid && histQuery.studyInstanceUid && currentQuery.studyInstanceUid !== histQuery.studyInstanceUid) ||
          (currentQuery.patientId && histQuery.patientId && currentQuery.patientId !== histQuery.patientId) ||
          (currentQuery.patientName && histQuery.patientName && currentQuery.patientName !== histQuery.patientName);
        if (isDifferent) {
          hasDifferentStudyInHistory = true;
          break;
        }
      }
    }
    if (hasDifferentStudyInHistory) {
      console.log("[handleChatbot] Detected different study/patient in history. Clearing history to prevent LLM confusion.");
      conversationHistory = [];
    }
  }
  return conversationHistory;
}

function studyDateSortKey(studyDate) {
  const date = String(studyDate ?? "").trim().replaceAll("-", "");
  return /^\d{8}$/.test(date) ? date : "";
}

async function chat({ prompt, model, history, images, onnxResult, domain, uploadedTempFiles }) {
  const answerLevel = detectAnswerLevel(prompt);
  const conversationHistory = filterStudyHistory(prompt, history);
  const chatbotImages = [];
  if (Array.isArray(images)) {
    images.forEach((img) => {
      if (img && img.data) {
        chatbotImages.push(img.data);
      } else if (typeof img === "string") {
        chatbotImages.push(img);
      }
    });
  }

  const dicomContext = await resolveChatContext({ prompt, domain, uploadedTempFiles, chatbotImages });

  // Intercept if no studies were found to avoid hallucinated/fabricated metadata from the LLM
  let parsedContext = null;
  try {
    parsedContext = JSON.parse(dicomContext);
  } catch (e) {
    // not JSON
  }

  if (parsedContext && parsedContext.studiesFound === 0) {
    const searchTarget = parsedContext.query?.patientName || parsedContext.query?.patientId || prompt;
    return {
      response: `Pasien atau studi dengan kata kunci "${searchTarget}" tidak ditemukan di Orthanc/PACS. Silakan periksa kembali nama atau ID pasien yang dimasukkan.`,
      answerLevel: answerLevel.name,
      dicomContextUsed: true,
      viewerLinks: [],
    };
  }

  const disambiguationResponse =
    buildStudyDisambiguationResponse(dicomContext);

  if (disambiguationResponse) {
    const candidatesForFrontend = parsedContext.candidates.map(c => ({
      orthancStudyId: c.orthancStudyId,
      patientName: normalizeDicomPersonName(c.patientName),
      patientId: c.patientId,
      studyDate: c.studyDate,
      modality: c.modality,
      studyDescription: c.studyDescription,
      seriesCount: c.seriesCount,
    }));
    candidatesForFrontend.sort((a, b) =>
      studyDateSortKey(b.studyDate).localeCompare(studyDateSortKey(a.studyDate))
    );

    return {
      response: disambiguationResponse,
      answerLevel: "Memilih studi",
      dicomContextUsed: true,
      disambiguationRequired: true,
      candidates: candidatesForFrontend,
      viewerLinks: [],
    };
  }

  const study = parsedContext?.studies?.[0];
  const studyId = study?.extracted?.orthancStudyId || study?.orthanc?.orthancStudyId;
  const fetchImages = studyId && chatbotImages.length === 0;
  const fastDicomResponse = !fetchImages
    ? buildFastDicomResponse(prompt, dicomContext, answerLevel)
    : null;

  if (fastDicomResponse) {
    const viewerLinks = isViewerRequest(prompt)
      ? getViewerLinks(prompt, fastDicomResponse, dicomContext)
      : [];

    return {
      response: postProcessAiResponse(
        appendViewerLinksIfNeeded(prompt, fastDicomResponse, dicomContext),
        prompt,
        viewerLinks
      ),
      answerLevel: answerLevel.name,
      dicomContextUsed: Boolean(dicomContext),
      viewerLinks,
      fastResponse: true,
    };
  }
  if (fetchImages) {
    chatbotImages.push(...await fetchStudyImages(studyId));
  }

  console.log(`[handleChatbot] ChatbotImages forwarded to LLM: ${chatbotImages.length}`);
  const messages = buildChatbotMessages(
    prompt,
    dicomContext,
    conversationHistory,
    chatbotImages,
    answerLevel,
    onnxResult
  );
  const { text: generatedResponseText, model: usedModel } = await aiChat.complete(messages, model);

  // Build structured metadata and ONNX block
  const structuredBlock = buildStructuredHybridBlock(dicomContext);

  let combinedText = generatedResponseText;
  if (structuredBlock) {
    combinedText = `${structuredBlock}\n\n**Analisis & Penjelasan Klinis:**\n${generatedResponseText}`;
  }

  const viewerLinks = isViewerRequest(prompt)
    ? getViewerLinks(prompt, combinedText, dicomContext)
    : [];
  let responseText = postProcessAiResponse(
    appendViewerLinksIfNeeded(prompt, combinedText, dicomContext),
    prompt,
    viewerLinks
  );
  let languageFallbackUsed = false;

  if (hasInvalidResponseLanguage(responseText)) {
    const fallbackResponse = buildDicomMetadataFallbackResponse(
      prompt,
      dicomContext,
      "Jawaban model tidak digunakan karena bahasa output tidak sesuai"
    );

    if (fallbackResponse) {
      responseText = postProcessAiResponse(
        appendViewerLinksIfNeeded(prompt, fallbackResponse, dicomContext),
        prompt,
        viewerLinks
      );
      languageFallbackUsed = true;
    }
  }

  return {
    response: responseText,
    model: usedModel,
    answerLevel: answerLevel.name,
    dicomContextUsed: Boolean(dicomContext),
    languageFallbackUsed,
    viewerLinks,
  };
}

module.exports = {
  chat,
};
