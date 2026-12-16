import { useEffect, useState } from "react";
import { Link, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import axios from "axios";
import "./patient-access.css";

function showError(error) {
  if (error.response?.status === 429) return "Terlalu banyak percobaan login. Coba lagi dalam 15 menit.";
  if (error.response?.status === 401) return "Login gagal atau sesi telah berakhir.";
  return error.response?.data?.error || "Permintaan belum dapat diproses.";
}

export function StaffGate({ roles = ["ADMIN", "RADIOGRAPHER", "DOCTOR"] }) {
  const [session, setSession] = useState(undefined);
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const controller = new AbortController();
    axios.get("/auth/session", { signal: controller.signal }).then(({ data }) => setSession(data))
      .catch((error) => { if (!axios.isCancel(error)) setSession(null); });
    return () => controller.abort();
  }, [location.pathname]);

  if (session === undefined) return <p role="status">Memuat sesi…</p>;
  if (!session || session.role === "PATIENT") return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  if (!roles.includes(session.role)) return <main className="access-page">
    <h1>Akses terbatas</h1><Link to={session.role === "ADMIN" ? "/admin/accounts" : "/vismed"}>Kembali</Link>
  </main>;
  return <>
    <aside className="staff-session">
      <span>{session.username} · {session.role}</span>
      <button type="button" onClick={async () => {
        try { await axios.post("/auth/logout"); navigate("/login", { replace: true }); }
        catch { window.alert("Gagal mengakhiri sesi."); }
      }}>Keluar</button>
    </aside>
    <Outlet />
  </>;
}

export function StaffLogin() {
  const navigate = useNavigate();
  const location = useLocation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <main className="access-page">
    <header><Link to="/">Beranda</Link><Link to="/patient-viewer">Portal pasien</Link></header>
    <h1>Login pegawai</h1>
    <section className="access-panel">
      <form onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setError("");
        const fields = Object.fromEntries(new FormData(event.currentTarget));
        try {
          const { data } = await axios.post("/auth/login", { ...fields, kind: "staff" });
          const from = location.state?.from;
          navigate(data.role === "ADMIN" ? "/admin/accounts" :
            typeof from === "string" && /^\/[a-z][a-z0-9-]*$/.test(from) ? from : "/vismed", { replace: true });
        } catch (err) { setError(showError(err)); }
        finally { setBusy(false); }
      }}>
        <label>Username<input name="username" required maxLength={80} autoComplete="username" /></label>
        <label>Password<input name="password" type="password" required maxLength={128} autoComplete="current-password" /></label>
        <button disabled={busy}>Masuk</button>
        {error && <p role="alert" className="access-error">{error}</p>}
      </form>
    </section>
  </main>;
}

export function StaffViewerLaunch() {
  useEffect(() => { window.location.replace("/ohif/"); }, []);
  return <main className="access-page">
    <h1>OHIF</h1>
    <a href="/ohif/">Buka penampil DICOM</a>
  </main>;
}

export function AccountAdmin() {
  const [pending, setPending] = useState(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    axios.get("/auth/patients/pending", { signal: controller.signal }).then(({ data }) => setPending(data))
      .catch((err) => { if (!axios.isCancel(err)) { setError(showError(err)); setPending([]); } });
    return () => controller.abort();
  }, []);

  async function submit(event, url, message) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await axios.post(url, Object.fromEntries(new FormData(form)));
      form.reset();
      setStatus(message);
      setPending((await axios.get("/auth/patients/pending")).data);
    } catch (err) { setError(showError(err)); }
    finally { setBusy(false); }
  }

  return <main className="access-page">
    <h1>Manajemen akun</h1>
    {error && <p role="alert" className="access-error">{error}</p>}
    {status && <p role="status">{status}</p>}
    <section className="access-panel">
      <h2>Aktivasi pasien</h2>
      <p>Verifikasi identitas pasien sebelum mengaitkan akun dengan rekam medis.</p>
      {pending === null ? <p role="status">Memuat permintaan…</p> : !pending.length ? <p>Tidak ada permintaan aktivasi.</p> :
        pending.map((patient) => <form key={patient.id} onSubmit={(event) =>
          submit(event, `/auth/patients/${patient.id}/activate`, "Akun pasien diaktifkan.")}>
          <label>Nomor RM terverifikasi<input name="patientID" defaultValue={patient.requested_patient_id} required /></label>
          <label>Issuer nomor RM<input name="issuer" maxLength={64} /></label>
          <label>Kode pendaftaran pasien<input name="registrationCode" required minLength={16}
            maxLength={16} autoComplete="off" /></label>
          <label className="access-confirm"><input type="checkbox" name="identityVerified" value="yes" required /> Identitas sudah diverifikasi</label>
          <button disabled={busy}>Aktifkan pasien</button>
        </form>)}
    </section>
    <section className="access-panel">
      <h2>Buat akun pegawai</h2>
      <form onSubmit={(event) => submit(event, "/auth/staff", "Akun pegawai dibuat.")}>
        <label>Username<input name="username" required minLength={3} maxLength={80} /></label>
        <label>Role<select name="role"><option value="RADIOGRAPHER">Radiografer</option>
          <option value="DOCTOR">Dokter</option><option value="ADMIN">Admin</option></select></label>
        <label>Password awal<input name="password" type="password" minLength={12} maxLength={128}
          required autoComplete="new-password" /></label>
        <button disabled={busy}>Buat akun</button>
      </form>
    </section>
  </main>;
}
