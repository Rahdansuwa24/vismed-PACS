import { useState, useRef, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import {
    ArrowLeft,
    Activity,
    Sparkles,
    Paperclip,
    Send,
    X,
    FileText,
    FileUp,
    Database,
    Trash2,
    Stethoscope,
} from "lucide-react";

import "./chat.css";
import logo from "../../assets/vismed-logo.png";
import { useTheme } from "../../context/useTheme";

const suggestionTemplates = [
    //{ label: "Analisis dengan ID", text: "analisis hasil pemeriksaan dengan orthancStudyId " },
    { label: "Analisis dengan Nama", text: "analisis hasil pemeriksaan dengan nama pasien " },
    { label: "Buka OHIF Viewer", text: "tampilkan link viewer untuk pasien " },
    { label: "Cari Rekam Medis", text: "cari rekam medis pasien " }
];

function FilePreview({ file, className }) {
    const img = useRef(null);
    useEffect(() => {
        const url = URL.createObjectURL(file);
        img.current.src = url;
        return () => URL.revokeObjectURL(url);
    }, [file]);
    return <img ref={img} className={className} alt="" />;
}

async function postChat({ prompt, history, model, files, domain, signal }) {
    let body = { prompt, history, model };
    if (files.length) {
        body = new FormData();
        body.append("prompt", prompt);
        body.append("history", JSON.stringify(history));
        body.append("model", model);
        if (domain) body.append("domain", domain);
        files.forEach(file => body.append("files", file.raw));
    }
    const { data } = await axios.post("/ai/chatbot", body, { signal });
    return { role: "ai", text: data.response, candidates: data.candidates,
        disambiguationRequired: data.disambiguationRequired };
}

const emptyMessages = [];
const visibleStudyCount = 5;
const studyDateFormatter = new Intl.DateTimeFormat("id-ID", {
    day: "2-digit", month: "long", year: "numeric", timeZone: "UTC",
});

function formatStudyDate(studyDate) {
    const dateText = String(studyDate ?? "").trim()
        .replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
    const date = new Date(`${dateText}T00:00:00Z`);
    return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dateText
        ? "Tidak tersedia"
        : studyDateFormatter.format(date);
}

function restoreChatMessage(msg) {
    if (!msg?.disambiguationRequired || !msg.candidates?.length ||
        !msg.text?.startsWith("Saya menemukan lebih dari satu studi") ||
        !msg.text.includes("[STUDY_CANDIDATE:")) {
        return msg;
    }

    return {
        ...msg,
        text: `Ditemukan ${msg.candidates.length} pemeriksaan yang cocok. Silakan pilih salah satu pemeriksaan pada kartu di bawah.`,
        candidates: [...msg.candidates].sort((a, b) =>
            String(b.studyDate ?? "").replaceAll("-", "")
                .localeCompare(String(a.studyDate ?? "").replaceAll("-", ""))
        ),
    };
}

function StudyCandidates({ candidates, expanded, canSend, onSelect, onToggle }) {
    const visibleCandidates = expanded ? candidates : candidates.slice(0, visibleStudyCount);
    const remainingCount = candidates.length - visibleStudyCount;
    const first = candidates[0];
    const hasMultiplePatients = candidates.some(c =>
        c.patientName !== first.patientName || c.patientId !== first.patientId
    );

    return (
        <div className="chatx-candidates">
            {visibleCandidates.map((c, ci) => (
                <button
                    key={c.orthancStudyId || c.studyInstanceUid || ci}
                    type="button"
                    className="chatx-candidate-btn"
                    onClick={() => onSelect(c)}
                    disabled={!canSend}
                >
                    <Stethoscope size={16} aria-hidden="true" />
                    <span className="chatx-candidate-details">
                        <strong>Tanggal studi: {formatStudyDate(c.studyDate)}</strong>
                        {hasMultiplePatients && (c.patientName || c.patientId) && (
                            <span>Pasien: {c.patientName}{c.patientName && c.patientId ? " · " : ""}{c.patientId && `ID: ${c.patientId}`}</span>
                        )}
                        {c.studyDescription?.trim() && <span>Deskripsi: {c.studyDescription}</span>}
                        <span className="chatx-candidate-meta">
                            {c.modality?.trim() && <span>Modalitas: {c.modality}</span>}
                            <span>Jumlah seri: {c.seriesCount ?? "Tidak tersedia"}</span>
                        </span>
                    </span>
                </button>
            ))}
            {remainingCount > 0 && (
                <button type="button" className="chatx-showmore-btn" aria-expanded={expanded} onClick={onToggle}>
                    {expanded ? "Tampilkan lebih sedikit" : `Tampilkan lebih banyak (${remainingCount} lagi)`}
                </button>
            )}
        </div>
    );
}

export default function ChatPage() {
    const navigate = useNavigate();
    const fileInputRef = useRef(null);
    const chatEndRef = useRef(null);

    // -------------------------------------------------------------------------
    // State
    // -------------------------------------------------------------------------
    const [files, setFiles] = useState([]);
    const [message, setMessage] = useState("");
    const [showUpload, setShowUpload] = useState(false);
    const [pendingChat, setPendingChat] = useState(null);
    const loading = pendingChat !== null;
    const request = useRef(null);
    const statusRequest = useRef(null);
    const [selectedModel, setSelectedModel] = useState("");
    const [uploadError, setUploadError] = useState("");
    const [selectedDomain, setSelectedDomain] = useState("");
    const { theme } = useTheme();
    const [aiStatus, setAiStatus] = useState({
        status: "checking",
        model: "",
        modelReady: false,
        checkedAt: null,
        error: null,
    });

    // State untuk history sidebar
    const [chats, setChats] = useState(() => {
        try {
            const saved = JSON.parse(localStorage.getItem("chat_history"));
            return Array.isArray(saved)
                ? saved.filter(chat => Array.isArray(chat?.messages)).map(chat => ({
                    ...chat, messages: chat.messages.map(restoreChatMessage),
                }))
                : [];
        } catch { return []; }
    });
    const [activeChatId, setActiveChatId] = useState(chats[0]?.id ?? null);
    const messages = chats.find(chat => chat.id === activeChatId)?.messages ?? emptyMessages;
    const model = aiStatus.models?.includes(selectedModel) ? selectedModel : aiStatus.model;
    const canSend = aiStatus.modelReady && !loading;

    // -------------------------------------------------------------------------
    // Event Handlers
    // -------------------------------------------------------------------------

    const handleUpload = (event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        if (file.size > 16 * 1024 * 1024 || !/\.(dcm|png|jpe?g)$/i.test(file.name)) {
            setUploadError("Pilih berkas DICOM, PNG, atau JPEG hingga 16 MiB.");
            return;
        }
        setUploadError("");
        setFiles([{ name: file.name, raw: file, size: (file.size / 1024).toFixed(1) + " KB",
            isImage: file.type.startsWith("image/") }]);
        setSelectedDomain("");
    };

    const handleInput = (e) => {
        const textarea = e.target;
        setMessage(textarea.value);

        textarea.style.height = "auto";
        const maxHeight = 120;
        textarea.style.height = Math.min(textarea.scrollHeight, maxHeight) + "px";
    };

    const handleKeyDown = (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            sendMessage();
        }
    };

    // -------------------------------------------------------------------------
    // Data Functions
    // -------------------------------------------------------------------------

    const updateChatMessages = (chatId, newMessages) => {
        setChats((prev) =>
            prev.map((chat) =>
                chat.id === chatId
                    ? {
                        ...chat,
                        messages: newMessages,
                        title:
                            chat.messages.length === 0 && newMessages.length > 0
                                ? newMessages[0]?.text?.slice(0, 25) || "New Chat"
                                : chat.title,
                    }
                    : chat
            )
        );
    };

    const sendMessage = async (candidate) => {
        const attachments = candidate ? [] : files;
        const prompt = candidate
            ? `analisis hasil pemeriksaan dengan orthancStudyId ${candidate.orthancStudyId}`
            : message.trim() || (attachments.length ? "Analisis berkas terlampir." : "");
        if (!canSend || request.current || !prompt) return;

        const chatId = activeChatId ?? Date.now();
        if (!activeChatId) {
            setChats(prev => [{ id: chatId, title: "New Chat", messages: [] }, ...prev]);
            setActiveChatId(chatId);
        }
        const userMsg = { role: "user", text: prompt, files: attachments };
        const updated = [...messages, userMsg];
        updateChatMessages(chatId, updated);
        const controller = new AbortController();
        request.current = controller;
        setPendingChat(chatId);
        if (!candidate) {
            setMessage("");
            setFiles([]);
            setSelectedDomain("");
            setUploadError("");
        }
        try {
            const history = messages.slice(-6).map(m => ({
                role: m.role === "user" ? "user" : "assistant", content: m.text || "",
            }));
            const reply = await postChat({ prompt, history, model, files: attachments,
                domain: selectedDomain, signal: controller.signal });
            updateChatMessages(chatId, [...updated, reply]);
        } catch (err) {
            if (!controller.signal.aborted) {
                updateChatMessages(chatId, [...updated, { role: "ai",
                    text: err.response?.data?.error || "Layanan AI sedang tidak tersedia.",
                }]);
            }
        } finally {
            request.current = null;
            if (!controller.signal.aborted) setPendingChat(null);
        }
    };

    const renderInlineText = (text, keyPrefix) => {
        const parts = String(text).split(/(\*\*[^*]+\*\*|https?:\/\/[^\s]+)/g);

        return parts.map((part, index) => {
            if (/^https?:\/\//i.test(part)) {
                const match = part.match(/^(.*?)([).,;!?]+)?$/);
                const href = match?.[1] || part;
                const trailing = match?.[2] || "";

                return (
                    <span key={`${keyPrefix}-url-${index}`}>
                        <a
                            href={href}
                            target="_blank"
                            rel="noreferrer"
                            className="chatx-link"
                        >
                            {href}
                        </a>
                        {trailing}
                    </span>
                );
            }

            if (/^\*\*[^*]+\*\*$/.test(part)) {
                return (
                    <strong key={`${keyPrefix}-bold-${index}`}>
                        {part.slice(2, -2)}
                    </strong>
                );
            }

            return part;
        });
    };

    const renderMessageText = (text) => {
        return String(text)
            .split("\n")
            .map((line, index) => {
                const cleanLine = line.replace(/^\s*[*-]\s+/, "");

                // Hide raw [STUDY_CANDIDATE:...] tags — rendered as buttons instead
                if (/^\[STUDY_CANDIDATE:[A-Fa-f0-9-]+\]$/.test(cleanLine.trim())) {
                    return null;
                }

                if (!cleanLine.trim()) {
                    return <br key={`line-${index}`} />;
                }

                return (
                    <div key={`line-${index}`}>
                        {renderInlineText(cleanLine, `line-${index}`)}
                    </div>
                );
            })
            .filter(Boolean);
    };

    // Handle clicking a study candidate button
    const handleSuggestionClick = (text) => {
        setMessage(text);
        const textarea = document.querySelector(".chatx-input");
        if (textarea) {
            textarea.focus();
        }
    };

    // -------------------------------------------------------------------------
    // Sidebar Functions
    // -------------------------------------------------------------------------

    const deleteChat = (chatId) => {
        if (!window.confirm("Hapus chat ini?")) return;

        const updatedChats = chats.filter(c => c.id !== chatId);
        setChats(updatedChats);

        if (chatId === activeChatId) {
            if (updatedChats.length > 0) {
                setActiveChatId(updatedChats[0].id);
            } else {
                setActiveChatId(null);
            }
        }
    };

    // -------------------------------------------------------------------------
    // Effects
    // -------------------------------------------------------------------------

    useEffect(() => {
        chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [messages, loading]);

    const checkAiStatus = useCallback(async () => {
        statusRequest.current?.abort();
        const controller = new AbortController();
        statusRequest.current = controller;
        try {
            const response = await axios.get("/ai/status", {
                signal: controller.signal,
                timeout: 5000,
            });
            const data = response.data || {};
            setAiStatus({
                status: data.status === "active" ? "active" : "offline",
                models: data.models || [],
                model: data.model || "",
                modelReady: Boolean(data.modelReady),
                checkedAt: data.checkedAt || new Date().toISOString(),
                error: data.error || null,
            });
        } catch (err) {
            if (err.code === "ERR_CANCELED") return;
            setAiStatus({
                status: "offline",
                model: "",
                modelReady: false,
                checkedAt: new Date().toISOString(),
                error: err.response?.data?.error || err.message || "Backend tidak terjangkau",
            });
        }
    }, []);

    useEffect(() => {
        let active = true;
        const refreshStatus = () => {
            if (!active) return;
            checkAiStatus();
        };

        refreshStatus();

        const timer = setInterval(() => {
            if (!document.hidden) {
                refreshStatus();
            }
        }, 5000);

        const handleVisibilityChange = () => {
            if (!document.hidden) {
                refreshStatus();
            }
        };

        document.addEventListener("visibilitychange", handleVisibilityChange);

        return () => {
            active = false;
            statusRequest.current?.abort();
            request.current?.abort();
            clearInterval(timer);
            document.removeEventListener("visibilitychange", handleVisibilityChange);
        };
    }, [checkAiStatus]);

    useEffect(() => {
        const handleClickOutside = (e) => {
            if (!e.target.closest(".chatx-upload-wrapper")) {
                setShowUpload(false);
            }
        };

        document.addEventListener("click", handleClickOutside);
        return () => document.removeEventListener("click", handleClickOutside);
    }, []);

    // Load chat from localStorage is now handled directly in state initialization

    // Save chat to localStorage
    useEffect(() => {
        localStorage.setItem("chat_history", JSON.stringify(chats, (key, value) => ["raw", "preview"].includes(key) ? undefined : value));
    }, [chats]);

    // -------------------------------------------------------------------------
    // Render
    // -------------------------------------------------------------------------

    return (
        <div className={`chatx-root ${theme}`}>
            {/* SIDEBAR */}
            <aside className="chatx-sidebar">
                <button
                    className="chatx-newchat"
                    onClick={() => {
                        const newChat = {
                            id: Date.now(),
                            title: "New Chat",
                            messages: [],
                            createdAt: new Date(),
                        };

                        setChats((prev) => [newChat, ...prev]);
                        setActiveChatId(newChat.id);
                    }}
                >
                    + New Chat
                </button>

                <div className="chatx-history">
                    {chats.map((chat) => (
                        <div
                            key={chat.id}
                            className={`chatx-history-item ${chat.id === activeChatId ? "active" : ""
                                }`}
                            onClick={() => {
                                setActiveChatId(chat.id);
                            }}
                        >
                            <div className="chatx-history-content">
                                <span>{chat.title}</span>

                                <button
                                    className="chatx-delete-btn"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        deleteChat(chat.id);
                                    }}
                                >
                                    <Trash2 size={14} />
                                </button>
                            </div>
                        </div>
                    ))}
                </div>
            </aside>

            {/* MAIN */}
            <div className="chatx-main">
                <header className="chatx-header">
                    <div className="chatx-logo-area">
                        <div
                            className="chatx-back"
                            onClick={() => {
                                if (window.history.length > 1) {
                                    navigate(-1);
                                } else {
                                    navigate("/vismed"); // fallback
                                }
                            }}
                        >
                            <ArrowLeft size={20} />
                        </div>
                        <img src={logo} className="chatx-logo-img" alt="logo" />
                        <span className="chatx-logo-text">VisMed Ai</span>
                    </div>
                    {aiStatus.models?.length > 1 && (
                        <label className="chatx-model">Model
                            <select value={model} disabled={loading} onChange={e => setSelectedModel(e.target.value)}>
                                {aiStatus.models.map(name => <option key={name}>{name}</option>)}
                            </select>
                        </label>
                    )}
                    <button
                        type="button"
                        className={`chatx-status ${aiStatus.status}`}
                        onClick={() => checkAiStatus()}
                        title={
                            aiStatus.status === "active"
                                ? `Konfigurasi siap · Model: ${model}${aiStatus.checkedAt ? ` · Dicek ${new Date(aiStatus.checkedAt).toLocaleTimeString("id-ID")}` : ""} (Klik untuk cek ulang)`
                                : aiStatus.status === "checking"
                                    ? "Memeriksa koneksi layanan AI..."
                                    : `AI belum siap${aiStatus.error ? ` · ${aiStatus.error}` : ""} (Klik untuk cek ulang)`
                        }
                        aria-live="polite"
                    >
                        <span className="chatx-status-pulse" aria-hidden="true"></span>
                        <span>
                            {aiStatus.status === "active"
                                ? "Siap"
                                : aiStatus.status === "checking"
                                    ? "Checking..."
                                    : "Belum siap"}
                        </span>
                    </button>
                </header>

                {/* CONTENT */}
                <div className="chatx-content">

                    {/* EMPTY STATE */}
                    {messages.length === 0 ? (
                        <div className="chatx-empty">
                            <h2 className="chatx-title">
                                What can I help you analyze today?
                            </h2>

                            <div className="chatx-cards">
                                <div className="chatx-card">
                                    <div className="chatx-card-icon">
                                        <Activity size={20} />
                                    </div>
                                    <div>
                                        <div className="chatx-card-title">
                                            Medical Imaging
                                        </div>
                                        <div className="chatx-card-desc">
                                            Upload and analyze X-rays, MRIs, CT scans
                                        </div>
                                    </div>
                                </div>

                                <div className="chatx-card">
                                    <div className="chatx-card-icon">
                                        <Sparkles size={20} />
                                    </div>
                                    <div>
                                        <div className="chatx-card-title">
                                            Ask Questions
                                        </div>
                                        <div className="chatx-card-desc">
                                            Get expert explanations
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="chatx-chat-area">
                            {messages.map((msg, index) => (
                                <div
                                    key={index}
                                    className={`chatx-chat-row ${msg.role === "user"
                                        ? "chatx-user"
                                        : "chatx-ai"
                                        }`}
                                >
                                    {msg.role === "ai" && (
                                        <div className="chatx-avatar">
                                            <Activity size={14} />
                                        </div>
                                    )}

                                    <div className="chatx-bubble">
                                        {msg.text && (
                                            <div className="chatx-message-text">
                                                {renderMessageText(msg.text)}
                                            </div>
                                        )}
                                        {msg.disambiguationRequired && Array.isArray(msg.candidates) && msg.candidates.length > 0 && (
                                            <StudyCandidates
                                                candidates={msg.candidates}
                                                expanded={Boolean(msg.expanded)}
                                                canSend={canSend}
                                                onSelect={sendMessage}
                                                onToggle={() => {
                                                    updateChatMessages(activeChatId, messages.map((item, i) => i === index ? { ...item, expanded: !item.expanded } : item));
                                                }}
                                            />
                                        )}
                                        {msg.files && msg.files.length > 0 && (
                                            <div className="chatx-bubble-files">
                                                {msg.files.map((file, i) => (
                                                    <div key={i} className="chatx-bubble-file">
                                                        {file.isImage && file.raw ? (
                                                            <FilePreview
                                                                file={file.raw}
                                                                className="chatx-bubble-img"
                                                            />
                                                        ) : (
                                                            <div className="chatx-bubble-file-doc">
                                                                <FileText size={16} />
                                                                <span>{file.name}</span>
                                                            </div>
                                                        )}
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ))}

                            {pendingChat === activeChatId && loading && (
                                <div className="chatx-chat-row chatx-ai">
                                    <div className="chatx-avatar">
                                        <Activity size={14} />
                                    </div>
                                    <div className="chatx-bubble chatx-loading">
                                        <span></span>
                                        <span></span>
                                        <span></span>
                                    </div>
                                </div>
                            )}

                            <div ref={chatEndRef} />
                        </div>
                    )}
                </div>

                {/* FILE BAR + DOMAIN SELECTOR */}
                {files.length > 0 && (
                    <div className="chatx-filebar">
                        {files.some(f => f.isImage) && (
                            <div className="chatx-domain-row">
                                <label className="chatx-domain-label">Jenis citra:</label>
                                <select
                                    className="chatx-domain-select"
                                    value={selectedDomain}
                                    onChange={e => setSelectedDomain(e.target.value)}
                                >
                                    <option value="">Auto-detect dari teks</option>
                                    <option value="xray">X-Ray Dada / Thorax</option>
                                    <option value="ct_chest">CT Scan Dada (CT Chest)</option>
                                    <option value="ct_brain">CT Scan Otak (CT Brain)</option>
                                    <option value="ecg">EKG / ECG</option>
                                    <option value="endoscopy">Endoskopi</option>
                                </select>
                            </div>
                        )}
                        {files.map((file, index) => (
                            <div key={index} className="chatx-file-item">
                                {file.isImage && file.raw ? (
                                    <FilePreview file={file.raw} className="chatx-file-img" />
                                ) : (
                                    <div className="chatx-file-icon">
                                        <FileText size={18} />
                                    </div>
                                )}

                                <div className="chatx-file-info">
                                    <div className="chatx-file-name">{file.name}</div>
                                    <div className="chatx-file-meta">{file.size}</div>
                                </div>

                                <button
                                    className="chatx-close"
                                    onClick={() => setFiles([])}
                                >
                                    <X size={16} />
                                </button>
                            </div>
                        ))}
                    </div>
                )}

                {/* SUGGESTION TEMPLATES */}
                <div className="chatx-suggestions">
                    {suggestionTemplates.map((template, idx) => (
                        <button
                            key={idx}
                            className="chatx-suggestion-chip"
                            onClick={() => handleSuggestionClick(template.text)}
                            disabled={loading}
                        >
                            {template.label}
                        </button>
                    ))}
                </div>

                {uploadError && <div role="alert">{uploadError}</div>}
                {/* INPUT */}
                <div className="chatx-inputbar">
                    <div className="chatx-upload-wrapper">
                        <button
                            className="chatx-upload-btn"
                            onClick={() => setShowUpload((prev) => !prev)}
                        >
                            <Paperclip size={18} />
                        </button>

                        {/* DROPDOWN */}
                        {showUpload && (
                            <div className="chatx-upload-dropdown">

                                <label className="chatx-upload-item">
                                    <FileUp size={16} />
                                    <span className="chatx-upload-text">DICOM, PNG, JPEG (16 MiB)</span>

                                    <input
                                        ref={fileInputRef}
                                        type="file"
                                        accept=".png,.jpg,.jpeg,.dcm"
                                        onChange={(e) => {
                                            handleUpload(e);
                                            setShowUpload(false);
                                        }}
                                        hidden
                                    />
                                </label>

                                <label
                                    className="chatx-upload-item"
                                    onClick={() => {
                                        window.location.href = "/orthanc";
                                        setShowUpload(false);
                                    }}
                                >
                                    <Database size={16} />
                                    <span className="chatx-upload-text">DICOM Orthanc</span>
                                </label>

                            </div>
                        )}
                    </div>

                    <textarea
                        className="chatx-input"
                        rows={1}
                        value={message}
                        placeholder="Type your message..."
                        onInput={handleInput}
                        onKeyDown={handleKeyDown}
                        disabled={loading}
                    />

                    <button
                        className="chatx-send-btn"
                        onClick={() => sendMessage()}
                        aria-label="Kirim pesan"
                        disabled={!canSend || (!message.trim() && !files.length)}
                    >
                        <Send size={18} />
                    </button>
                </div>
            </div>

        </div>
    );
}
