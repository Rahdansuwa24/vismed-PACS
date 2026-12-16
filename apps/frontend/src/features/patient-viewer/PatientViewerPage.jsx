import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import PatientAccessModal from "./components/PatientAccessModal";
import "./patient-access.css";

const PORTAL = "/pacs/patient-view";
const statuses = {
  absent: "Belum ada DICOM SR untuk pemeriksaan ini.",
  non_final: "Laporan sedang menunggu penyelesaian atau verifikasi.",
  unsupported: "Format DICOM SR pemeriksaan ini belum didukung.",
  unavailable: "Laporan belum dapat dimuat.",
};

function Report({ sr }) {
  if (!sr) return null;
  if (sr.status !== "available") return <p role="status">{statuses[sr.status]}</p>;
  return <div>
    {sr.partial && <p>Sebagian dokumen belum dapat ditampilkan.</p>}
    {sr.reports.map((report) => <article key={report.instanceUID}>
      <h3>Laporan {report.date}</h3>
      {report.observers?.length > 0 && <p>Diverifikasi oleh {report.observers.map((entry) => entry.name).filter(Boolean).join(", ")}</p>}
      <dl>
        {report.items.map((item, index) => <div key={index}>
          <dt>{item.concept?.meaning || ({ TEXT: "Temuan", NUM: "Pengukuran", IMAGE: "Referensi citra" }[item.type] || "Koordinat")}</dt>
          <dd>{item.type === "TEXT" ? item.text : item.type === "NUM" ?
            [item.value, item.unit?.meaning || item.unit?.value].filter(Boolean).join(" ") :
            item.references ? (item.references.map((entry) => entry.sopInstanceUID).join(", ") || "Citra tidak tersedia") :
              [item.graphicType, item.coordinates?.join(", ")].filter(Boolean).join(" · ")}</dd>
        </div>)}
      </dl>
    </article>)}
  </div>;
}

function errorText(error, fallback) {
  if (error.response?.status === 401) return "Sesi berakhir atau login tidak berhasil.";
  if (error.response?.status === 429) return "Terlalu banyak percobaan. Coba lagi dalam 15 menit.";
  return error.response?.data?.error || fallback;
}

export default function PatientViewerPage() {
  const [portal, setPortal] = useState(null);
  const [selected, setSelected] = useState("");
  const [sr, setSr] = useState(null);
  const [viewer, setViewer] = useState(null);
  const [viewerExpired, setViewerExpired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reportBusy, setReportBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshReport, setRefreshReport] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    axios.get(PORTAL, { signal: controller.signal }).then(({ data }) => setPortal(data))
      .catch((err) => {
        if (!axios.isCancel(err) && err.response?.status !== 401 && err.response?.status !== 403) {
          setError("Portal belum dapat dimuat.");
        }
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    axios.get(`${PORTAL}/studies/${encodeURIComponent(selected)}/sr`, { signal: controller.signal })
      .then(({ data }) => setSr(data))
      .catch((err) => {
        if (axios.isCancel(err)) return;
        if (err.response?.status === 401) {
          setPortal(null);
          setSelected("");
          setViewer(null);
          setError("Sesi berakhir. Silakan masuk kembali.");
        } else {
          setSr({ status: "unavailable" });
        }
      }).finally(() => { if (!controller.signal.aborted) setReportBusy(false); });
    return () => controller.abort();
  }, [selected, refreshReport]);

  useEffect(() => {
    if (!viewer) return;
    const timer = setTimeout(() => {
      setViewer(null);
      setViewerExpired(true);
    }, Math.max(0, Date.parse(viewer.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [viewer]);

  async function authenticate(values, register) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (register) {
        const { data } = await axios.post("/auth/register", values);
        setNotice(`Kode pendaftaran: ${data.registrationCode}. Tunjukkan kode ini kepada petugas saat verifikasi identitas.`);
      } else {
        await axios.post("/auth/login", { kind: "patient", username: values.patientID, password: values.password });
        setPortal((await axios.get(PORTAL)).data);
      }
    } catch (err) {
      setError(errorText(err, "Permintaan akun belum dapat diproses."));
    } finally { setBusy(false); }
  }

  async function openViewer() {
    setBusy(true);
    setError("");
    try {
      const { data } = await axios.post(`${PORTAL}/studies/${encodeURIComponent(selected)}/viewer`);
      setViewer(data);
      setViewerExpired(false);
    } catch (err) {
      setError(errorText(err, "Citra belum dapat dibuka."));
      if (err.response?.status === 401) {
        setPortal(null);
        setSelected("");
        setViewer(null);
      }
    } finally { setBusy(false); }
  }

  async function logout() {
    setBusy(true);
    setError("");
    try {
      await axios.post("/auth/logout");
      setPortal(null);
      setViewer(null);
      setSelected("");
      setNotice("");
      setSr(null);
    } catch {
      setError("Gagal mengakhiri sesi. Coba lagi.");
    } finally { setBusy(false); }
  }

  return <main className="access-page">
    <header><Link to="/">Beranda</Link><Link to="/login">Login pegawai</Link></header>
    <h1>Portal pasien</h1>
    {error && <p role="alert" className="access-error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {loading ? <p role="status">Memuat sesi…</p> : !portal ? (
      <PatientAccessModal submit={authenticate} busy={busy} />
    ) : <>
      <section className="access-panel">
        <div className="access-actions"><h2>Pemeriksaan</h2>
          <button type="button" className="access-secondary" onClick={logout} disabled={busy}>Keluar</button>
        </div>
        {!portal.studies.length ? <p>Belum ada pemeriksaan yang dapat diakses.</p> : <label>Pilih pemeriksaan
          <select value={selected} disabled={busy} onChange={(event) => {
            setSelected(event.target.value); setViewer(null); setViewerExpired(false); setSr(null);
            setReportBusy(Boolean(event.target.value));
          }}>
            <option value="">Pilih pemeriksaan</option>
            {portal.studies.map((study) => <option key={study.studyInstanceUID} value={study.studyInstanceUID}>
              {[study.date, study.description || "Pemeriksaan radiologi"].filter(Boolean).join(" · ")}
            </option>)}
          </select>
        </label>}
        {selected && <div className="access-actions">
          {portal.viewerEnabled ? <button disabled={busy} type="button" onClick={openViewer}>
            {viewerExpired ? "Perbarui akses citra" : "Buka citra"}
          </button> : <p>Viewer citra pasien belum tersedia.</p>}
          {viewerExpired && <p role="status">Akses citra telah kedaluwarsa.</p>}
        </div>}
      </section>
      {viewer && <iframe className="access-frame" title="Citra pemeriksaan" src={viewer.url} referrerPolicy="no-referrer" />}
      {selected && <section className="access-panel">
        <div className="access-actions"><h2>Hasil dokter</h2>
          {sr?.status === "unavailable" && <button type="button" onClick={() => {
            setReportBusy(true); setSr(null); setRefreshReport((value) => value + 1);
          }}>Muat ulang</button>}
        </div>
        {reportBusy ? <p role="status">Memuat laporan…</p> : <Report sr={sr} />}
      </section>}
    </>}
  </main>;
}
