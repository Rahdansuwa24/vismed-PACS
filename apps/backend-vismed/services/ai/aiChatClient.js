const axios = require("axios");
const { getAiChatConfig } = require("../../config/env");

class ChatError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function status(config = getAiChatConfig()) {
  const models = [...new Set([config.model, config.fallbackModel].filter(Boolean))];
  let validUrl = false;
  try {
    const url = new URL(config.baseUrl);
    validUrl = ["http:", "https:"].includes(url.protocol) &&
      !url.username && !url.password && !url.search && !url.hash;
  } catch { /* An unset or invalid endpoint leaves the service unconfigured. */ }
  const modelReady = Boolean(validUrl && config.apiKey && config.model);
  return {
    status: modelReady ? "active" : "offline",
    service: "openai-compatible",
    model: config.model,
    modelReady,
    models,
    availableModels: models.length,
    checkedAt: new Date().toISOString(),
  };
}

function selectModel(requested, config = getAiChatConfig()) {
  const readiness = status(config);
  if (!readiness.modelReady) throw new ChatError(503, "Konfigurasi layanan AI belum lengkap.");
  if (requested !== undefined && !readiness.models.includes(requested)) {
    throw new ChatError(400, "Model AI tidak tersedia.");
  }
  return requested ?? config.model;
}

function mediaMessage(role, text, images) {
  if (!images.length) return { role, content: text };
  const content = [{ type: "text", text }];
  for (const data of images) {
    if (typeof data !== "string" || !data) throw new ChatError(400, "Data gambar tidak valid.");
    const mime = data.startsWith("/9j/") ? "image/jpeg" : "image/png";
    content.push({ type: "image_url", image_url: { url: `data:${mime};base64,${data}` } });
  }
  return { role, content };
}

async function complete(messages, requested) {
  const config = getAiChatConfig();
  const first = selectModel(requested, config);
  const models = [...new Set([first, config.fallbackModel].filter(Boolean))];
  const signal = AbortSignal.timeout(config.timeout);
  for (const model of models) {
    try {
      const { data } = await axios.post(`${config.baseUrl}/chat/completions`, {
        model, messages, stream: false,
      }, {
        headers: { Authorization: `Bearer ${config.apiKey}` },
        signal,
        maxRedirects: 0,
      });
      const text = data?.choices?.[0]?.message?.content;
      if (typeof text === "string" && text.trim()) return { text, model };
    } catch (err) {
      if (signal.aborted || err.code === "ETIMEDOUT" || err.response?.status === 504) {
        throw new ChatError(504, "Waktu tunggu layanan AI habis.");
      }
      const code = err.response?.status;
      if (code && code < 500 && ![404, 429].includes(code)) break;
    }
  }
  throw new ChatError(502, "Layanan AI gagal memberikan jawaban. Silakan coba lagi nanti.");
}

module.exports = { ChatError, status, selectModel, mediaMessage, complete };
