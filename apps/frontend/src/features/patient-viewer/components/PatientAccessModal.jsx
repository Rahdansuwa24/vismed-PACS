import { useId, useState } from "react";
import { Link } from "react-router-dom";
import logo from "../../../assets/vismed-logo.png";

export default function PatientAccessModal({
  submit,
  busy,
  error = "",
  notice = "",
  registrationCode = "",
  onModeChange,
}) {
  const [register, setRegister] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [localError, setLocalError] = useState("");
  const rmId = useId();
  const pwId = useId();
  const confirmId = useId();

  function switchMode(nextRegister) {
    setRegister(nextRegister);
    setShowPassword(false);
    setShowConfirm(false);
    setLocalError("");
    onModeChange?.();
  }

  function handleSubmit(event) {
    event.preventDefault();
    setLocalError("");
    const values = Object.fromEntries(new FormData(event.currentTarget));
    if (register && values.password !== values.confirmation) {
      setLocalError("Konfirmasi password tidak cocok dengan password.");
      return;
    }
    submit(values, register);
  }

  const displayedError = localError || error;

  return (
    <section className="access-shell" aria-label={register ? "Pendaftaran akun pasien" : "Login portal pasien"}>
      <div className="access-aside">
        <div className="access-aside-head">
          <img
            src={logo}
            alt="Visual Medical"
            className="access-aside-logo"
            width="44"
            height="44"
          />
          <p className="access-aside-kicker">Portal Pasien VisMed</p>
          <h1 className="access-aside-title">
            {register ? "Ajukan akses hasil radiologi Anda." : "Akses hasil pemeriksaan dengan aman."}
          </h1>
          <p className="access-aside-desc">
            {register
              ? "Daftarkan nomor rekam medis Anda untuk mendapatkan kode verifikasi bagi petugas."
              : "Lihat daftar pemeriksaan radiologi dan ringkasan laporan dokter yang sudah diverifikasi."}
          </p>
        </div>

        <ul className="access-aside-list">
          <li>
            <strong>Verifikasi identitas</strong>
            <span>Akun baru diaktifkan oleh petugas setelah pencocokan nomor RM dan kode pendaftaran.</span>
          </li>
          <li>
            <strong>Akses terbatas milik sendiri</strong>
            <span>Setiap akun pasien hanya menampilkan pemeriksaan yang terhubung ke nomor RM tersebut.</span>
          </li>
        </ul>

        <p className="access-aside-foot">
          Dokter atau radiografer? <Link to="/login">Masuk melalui halaman pegawai</Link>
        </p>
      </div>

      <div className="access-form-wrap">
        <div className="access-tabs" role="tablist" aria-label="Pilih mode akses pasien">
          <button
            type="button"
            role="tab"
            aria-selected={!register}
            className={`access-tab${!register ? " is-active" : ""}`}
            disabled={busy}
            onClick={() => switchMode(false)}
          >
            Masuk
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={register}
            className={`access-tab${register ? " is-active" : ""}`}
            disabled={busy}
            onClick={() => switchMode(true)}
          >
            Daftar akun
          </button>
        </div>

        <div className="access-form-head">
          <h2>{register ? "Daftar akun pasien" : "Masuk sebagai pasien"}</h2>
          <p className="access-form-subtitle">
            {register
              ? "Gunakan nomor rekam medis Anda dan buat password minimal 12 karakter."
              : "Masukkan nomor rekam medis dan password akun pasien yang sudah aktif."}
          </p>
        </div>

        {displayedError && (
          <p role="alert" className="access-alert access-alert-error">
            Perhatian: {displayedError}
          </p>
        )}

        {notice && (
          <div role="status" className="access-alert access-alert-status">
            <span>{notice}</span>
            {registrationCode && (
              <code className="access-reg-code">{registrationCode}</code>
            )}
          </div>
        )}

        <form className="access-form" key={String(register)} onSubmit={handleSubmit}>
          <div className="access-field">
            <label htmlFor={rmId}>Nomor rekam medis</label>
            <input
              id={rmId}
              name="patientID"
              type="text"
              required
              maxLength={64}
              autoComplete="username"
              placeholder="Contoh: RM-001234"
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
                minLength={register ? 12 : undefined}
                autoComplete={register ? "new-password" : "current-password"}
                placeholder={register ? "Minimal 12 karakter" : "Masukkan password"}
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
            {register && (
              <p className="access-hint">Gunakan 12 hingga 128 karakter.</p>
            )}
          </div>

          {register && (
            <div className="access-field">
              <label htmlFor={confirmId}>Konfirmasi password</label>
              <div className="access-input-group">
                <input
                  id={confirmId}
                  name="confirmation"
                  type={showConfirm ? "text" : "password"}
                  required
                  minLength={12}
                  maxLength={128}
                  autoComplete="new-password"
                  placeholder="Ulangi password"
                />
                <button
                  type="button"
                  className="access-pw-toggle"
                  aria-label={showConfirm ? "Sembunyikan konfirmasi password" : "Tampilkan konfirmasi password"}
                  aria-pressed={showConfirm}
                  onClick={() => setShowConfirm((value) => !value)}
                >
                  {showConfirm ? "Tutup" : "Lihat"}
                </button>
              </div>
            </div>
          )}

          <button type="submit" className="access-btn-primary" disabled={busy}>
            {busy
              ? register
                ? "Mengirim pendaftaran..."
                : "Memproses login..."
              : register
                ? "Ajukan aktivasi akun"
                : "Masuk ke portal pasien"}
          </button>
        </form>

        <p className="access-inline-switch">
          <span>{register ? "Sudah memiliki akun aktif?" : "Belum punya akun portal pasien?"}</span>
          <button
            type="button"
            className="access-link-btn"
            disabled={busy}
            onClick={() => switchMode(!register)}
          >
            {register ? "Masuk di sini" : "Daftar akun baru"}
          </button>
        </p>
      </div>
    </section>
  );
}
