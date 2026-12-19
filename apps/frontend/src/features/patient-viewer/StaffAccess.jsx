import { useEffect, useId, useState } from "react";
import { Link, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import axios from "axios";
import logo from "../../assets/vismed-logo.png";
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

  if (session === undefined) return <p role="status" className="access-loading">Memuat sesi…</p>;
  if (!session || session.role === "PATIENT") return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  if (!roles.includes(session.role)) return <main className="access-page">
    <div className="access-container">
      <h1 className="access-page-title">Akses terbatas</h1>
      <section className="access-panel">
        <p>Akun Anda tidak memiliki izin untuk membuka halaman ini.</p>
        <Link to={session.role === "ADMIN" ? "/admin/accounts" : "/vismed"} className="access-nav-link">Kembali</Link>
      </section>
    </div>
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
  const [showPassword, setShowPassword] = useState(false);
  const userId = useId();
  const pwId = useId();

  return (
    <main className="access-page access-page-auth">
      <header className="access-header">
        <Link to="/" className="access-brand-link" aria-label="Visual Medical, Beranda">
          <img src={logo} alt="Visual Medical" className="access-brand-logo" width="36" height="36" />
          <span>Visual Medical</span>
        </Link>
        <nav className="access-nav" aria-label="Navigasi akses">
          <Link to="/" className="access-nav-link">Beranda</Link>
          <Link to="/patient-viewer" className="access-nav-link">Portal pasien</Link>
        </nav>
      </header>

      <section className="access-shell" aria-label="Login pegawai">
        <div className="access-aside">
          <div className="access-aside-head">
            <img src={logo} alt="Visual Medical" className="access-aside-logo" width="44" height="44" />
            <p className="access-aside-kicker">Akses Staf VisMed PACS</p>
            <h1 className="access-aside-title">Ruang kerja klinis dan radiologi.</h1>
            <p className="access-aside-desc">
              Masuk dengan akun pegawai yang terdaftar untuk mengakses worklist, viewer OHIF, dan layanan administrasi.
            </p>
          </div>

          <ul className="access-aside-list">
            <li>
              <strong>Radiografer</strong>
              <span>Pengelolaan worklist, konversi video endoskopi, dan pengunggahan citra.</span>
            </li>
            <li>
              <strong>Dokter</strong>
              <span>Akses baca klinis ke pemeriksaan radiologi dan asisten AI.</span>
            </li>
            <li>
              <strong>Admin</strong>
              <span>Pembuatan akun pegawai dan aktivasi akun pasien.</span>
            </li>
          </ul>

          <p className="access-aside-foot">
            Pasien yang ingin melihat hasil? <Link to="/patient-viewer">Buka portal pasien</Link>
          </p>
        </div>

        <div className="access-form-wrap">
          <div className="access-form-head">
            <h2>Login pegawai</h2>
            <p className="access-form-subtitle">
              Masukkan username dan password akun VisMed Anda.
            </p>
          </div>

          {error && (
            <p role="alert" className="access-alert access-alert-error">
              Perhatian: {error}
            </p>
          )}

          <form
            className="access-form"
            onSubmit={async (event) => {
              event.preventDefault();
              setBusy(true);
              setError("");
              const fields = Object.fromEntries(new FormData(event.currentTarget));
              try {
                const { data } = await axios.post("/auth/login", { ...fields, kind: "staff" });
                const from = location.state?.from;
                navigate(
                  data.role === "ADMIN"
                    ? "/admin/accounts"
                    : typeof from === "string" && /^\/[a-z][a-z0-9-]*$/.test(from)
                      ? from
                      : "/vismed",
                  { replace: true }
                );
              } catch (err) {
                setError(showError(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="access-field">
              <label htmlFor={userId}>Username</label>
              <input
                id={userId}
                name="username"
                type="text"
                required
                maxLength={80}
                autoComplete="username"
                placeholder="Username pegawai"
              />
            </div>

            <div className="access-field">
              <label htmlFor={pwId}>Password</label>
              <div className="access-input-group">
                <input
                  id={pwId}
                  name="password"
                  type={showPassword ? "text" : "password"}
                  required
                  maxLength={128}
                  autoComplete="current-password"
                  placeholder="Masukkan password"
                />
                <button
                  type="button"
                  className="access-pw-toggle"
                  aria-label={showPassword ? "Sembunyikan password" : "Tampilkan password"}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((value) => !value)}
                >
                  {showPassword ? "Tutup" : "Lihat"}
                </button>
              </div>
            </div>

            <button type="submit" className="access-btn-primary" disabled={busy}>
              {busy ? "Memproses login..." : "Masuk ke VisMed"}
            </button>
          </form>

          <p className="access-inline-switch">
            <span>Belum memiliki akun pegawai? Hubungi Admin rumah sakit untuk pembuatan akun.</span>
          </p>
        </div>
      </section>
    </main>
  );
}

export function StaffViewerLaunch() {
  useEffect(() => { window.location.replace("/ohif/"); }, []);
  return <main className="access-page">
    <div className="access-container">
      <h1 className="access-page-title">OHIF</h1>
      <section className="access-panel">
        <a href="/ohif/" className="access-btn-primary">Buka penampil DICOM</a>
      </section>
    </div>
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
    <div className="access-container">
      <h1 className="access-page-title">Manajemen akun</h1>
      {error && <p role="alert" className="access-alert access-alert-error">{error}</p>}
      {status && <p role="status" className="access-alert access-alert-status">{status}</p>}
      <section className="access-panel">
        <h2>Aktivasi pasien</h2>
        <p className="access-form-subtitle">Verifikasi identitas pasien sebelum mengaitkan akun dengan rekam medis.</p>
        {pending === null ? <p role="status">Memuat permintaan…</p> : !pending.length ? <p>Tidak ada permintaan aktivasi.</p> :
          pending.map((patient) => <form key={patient.id} onSubmit={(event) =>
            submit(event, `/auth/patients/${patient.id}/activate`, "Akun pasien diaktifkan.")}>
            <label>Nomor RM terverifikasi<input name="patientID" type="text" defaultValue={patient.requested_patient_id} required /></label>
            <label>Issuer nomor RM<input name="issuer" type="text" maxLength={64} /></label>
            <label>Kode pendaftaran pasien<input name="registrationCode" type="text" required minLength={16}
              maxLength={16} autoComplete="off" /></label>
            <label className="access-confirm"><input type="checkbox" name="identityVerified" value="yes" required /> Identitas sudah diverifikasi</label>
            <button type="submit" className="access-btn-primary" disabled={busy}>Aktifkan pasien</button>
          </form>)}
      </section>
      <section className="access-panel">
        <h2>Buat akun pegawai</h2>
        <form onSubmit={(event) => submit(event, "/auth/staff", "Akun pegawai dibuat.")}>
          <label>Username<input name="username" type="text" required minLength={3} maxLength={80} /></label>
          <label>Role<select name="role"><option value="RADIOGRAPHER">Radiografer</option>
            <option value="DOCTOR">Dokter</option><option value="ADMIN">Admin</option></select></label>
          <label>Password awal<input name="password" type="password" minLength={12} maxLength={128}
            required autoComplete="new-password" /></label>
          <button type="submit" className="access-btn-primary" disabled={busy}>Buat akun</button>
        </form>
      </section>
    </div>
  </main>;
}
