import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import logo from "../../../assets/vismed-logo.png";

function formatServiceLabel(status) {
  if (status === "active") return "Active";
  if (status === "checking") return "Checking";
  return "Offline";
}

const DashboardNavbar = () => {
  const [systemStatus, setSystemStatus] = useState({
    overall: "checking",
    services: {
      backend: "checking",
      orthanc: "checking",
      ai: "checking",
      ecg: "checking",
    },
    checkedAt: null,
  });

  const checkSystemStatus = useCallback(async (signal) => {
    const [sysRes, aiRes, ecgRes] = await Promise.allSettled([
      axios.get("/pacs/system-status", { signal, timeout: 4000 }),
      axios.get("/ai/status", { signal, timeout: 4500 }),
      axios.get("/pacs/ecg-status", { signal, timeout: 4000 }),
    ]);

    if (signal?.aborted) return;

    const backendUp = [sysRes, aiRes, ecgRes].some(
      (result) => result.status === "fulfilled",
    );
    const backend = backendUp ? "active" : "offline";
    const orthanc =
      sysRes.status === "fulfilled" && sysRes.value.data?.orthanc === "active"
        ? "active"
        : "offline";
    const ai =
      aiRes.status === "fulfilled" && aiRes.value.data?.status === "active"
        ? "active"
        : "offline";
    const ecg =
      ecgRes.status === "fulfilled" && ecgRes.value.data?.status === "active"
        ? "active"
        : "offline";

    let overall = "degraded";
    if (backend === "offline") {
      overall = "offline";
    } else if (orthanc === "active" && ai === "active") {
      overall = "active";
    }

    setSystemStatus({
      overall,
      services: { backend, orthanc, ai, ecg },
      checkedAt: new Date().toISOString(),
    });
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    const refreshStatus = () => {
      if (!active) return;
      checkSystemStatus(controller.signal);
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
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [checkSystemStatus]);

  const statusLabel =
    systemStatus.overall === "active"
      ? "System Active"
      : systemStatus.overall === "degraded"
        ? "Partial Active"
        : systemStatus.overall === "checking"
          ? "Checking..."
          : "System Offline";

  const { services, checkedAt } = systemStatus;
  const statusTooltip = [
    `Backend: ${formatServiceLabel(services.backend)}`,
    `Orthanc PACS: ${formatServiceLabel(services.orthanc)}`,
    `VisMed AI: ${formatServiceLabel(services.ai)}`,
    `ECG Forwarder: ${formatServiceLabel(services.ecg)}`,
    checkedAt
      ? `Dicek ${new Date(checkedAt).toLocaleTimeString("id-ID")}`
      : null,
    "(Klik untuk cek ulang)",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="vismedX_navbar">
      <Link
        to="/"
        className="vismedX_logoBox"
        aria-label="Kembali ke Portal Utama VisMed PACS"
        style={{ textDecoration: "none" }}
      >
        <img src={logo} alt="logo" className="vismedX_logoImg" />
        <div>
          <h2>VisMed</h2>
          <p>Medical Imaging Platform</p>
        </div>
      </Link>

      <button
        type="button"
        className={`vismedX_status ${systemStatus.overall}`}
        onClick={() => checkSystemStatus()}
        title={statusTooltip}
        aria-live="polite"
      >
        <span className="vismedX_dot" aria-hidden="true"></span>
        <span>{statusLabel}</span>
      </button>
    </div>
  );
};

export default DashboardNavbar;
