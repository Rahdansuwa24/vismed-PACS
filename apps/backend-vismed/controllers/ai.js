const fs = require("node:fs");
const aiChat = require("../services/ai/aiChatClient");
const { chat } = require("../services/ai/chatbot");
const { analyzeDicom } = require("../services/ai/dicomAnalysis");

function sendChatError(res, err) {
  if (err instanceof aiChat.ChatError) return res.status(err.status).json({ error: err.message });
  return res.status(500).json({ error: "Layanan AI sedang tidak tersedia." });
}

function parseHistory(history = []) {
  if (typeof history === "string") {
    try { history = JSON.parse(history); }
    catch { throw new aiChat.ChatError(400, "Format history tidak valid."); }
  }
  if (!Array.isArray(history) || history.some(msg =>
    !["user", "assistant"].includes(msg?.role) || typeof msg.content !== "string"
  )) throw new aiChat.ChatError(400, "Format history tidak valid.");
  return history.slice(-6).map(({ role, content }) => ({ role, content }));
}

async function handleChatbot(req, res) {
  const uploadedTempFiles = req.files || [];
  try {
    const body = req.body || {};
    const prompt = req.query.prompt || body.prompt;
    if (typeof prompt !== "string" || !prompt.trim()) {
      return res.status(400).json({ error: "Query prompt wajib diisi" });
    }
    const result = await chat({
      prompt,
      model: aiChat.selectModel(body.model),
      history: parseHistory(body.history ?? []),
      images: body.images,
      onnxResult: body.onnxResult,
      domain: body.domain,
      uploadedTempFiles,
    });
    return res.json(result);
  } catch (err) {
    return sendChatError(res, err);
  } finally {
    for (const file of uploadedTempFiles) {
      try {
        fs.rmSync(file.path, { force: true });
      } catch (err) {
        console.error("Failed to delete temp file:", file.path, err.message);
      }
    }
  }
}

async function handleDicomAnalysisCallback(req, res) {
  try {
    return res.json(await analyzeDicom(req.body || {}));
  } catch (err) {
    return sendChatError(res, err);
  }
}

function getStatus(req, res) {
  return res.json(aiChat.status());
}

function getModels(req, res) {
  const config = aiChat.status();
  return res.json({ ...config, models: config.models.map(name => ({ name })) });
}

module.exports = {
  handleChatbot,
  handleDicomAnalysisCallback,
  getModels,
  getStatus,
};
