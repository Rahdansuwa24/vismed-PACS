import { useState } from "react";

export default function PatientAccessModal({ submit, busy }) {
  const [register, setRegister] = useState(false);
  return <section className="access-panel">
    <h2>{register ? "Daftar akun pasien" : "Masuk sebagai pasien"}</h2>
    <form key={register} onSubmit={(event) => {
      event.preventDefault();
      submit(Object.fromEntries(new FormData(event.currentTarget)), register);
    }}>
      <label>Nomor rekam medis<input name="patientID" required maxLength={64} autoComplete="username" /></label>
      <label>Password<input name="password" type="password" required maxLength={128}
        minLength={register ? 12 : undefined} autoComplete={register ? "new-password" : "current-password"} /></label>
      {register && <label>Konfirmasi password<input name="confirmation" type="password" required
        minLength={12} maxLength={128} autoComplete="new-password" /></label>}
      <button disabled={busy}>{register ? "Ajukan aktivasi" : "Masuk"}</button>
    </form>
    <button className="access-secondary" type="button" disabled={busy}
      onClick={() => setRegister(!register)}>{register ? "Kembali ke login" : "Daftar akun"}</button>
  </section>;
}
