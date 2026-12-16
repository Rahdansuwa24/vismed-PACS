import { useEffect, useState } from "react";
import axios from "axios";
import { Link } from "react-router-dom";
import "./worklist-manager.css";

const API = "/mwl/manager";
const MODALITIES = ["CT", "CR", "DX", "US", "ES", "MR", "XC", "XR"];
const STATUSES = ["PENDING", "SCHEDULED", "COMPLETED", "CANCELLED"];
const DEMOGRAPHICS = [
  ["patientID", "Patient ID"], ["patientName", "Nama pasien"],
  ["birthDate", "Tanggal lahir", "date"], ["sex", "Jenis kelamin"],
];
const SCHEDULE = [
  ["accessionNumber", "Accession Number"], ["scheduleDate", "Tanggal pemeriksaan", "date"],
  ["scheduleTime", "Jam pemeriksaan", "time"], ["procedureCode", "Kode tindakan"],
  ["modality", "Modalitas"], ["room", "Ruangan"], ["aet", "Station AET"],
  ["procedureDesc", "Deskripsi tindakan"],
];
const MAPPING = [
  ["procedureCode", "Kode tindakan"], ["modality", "Modalitas"], ["room", "Ruangan"],
  ["stationAet", "Station AET"], ["procedureDesc", "Deskripsi tindakan"],
];
const REQUIRED = ["patientID", "patientName", "birthDate", "accessionNumber", "scheduleDate", "scheduleTime", "modality"];
const ACTION_LABELS = {
  create: "Buat order sintetis", schedule: "Schedule", reschedule: "Pindah alat / Reschedule",
  demographics: "Edit demografi", regenerate: "Regenerate .wl", complete: "Completed", cancel: "Cancel order",
};
const timeZone = "Asia/Jakarta";
const worklistDate = (date = new Date()) => new Intl.DateTimeFormat("sv-SE", { timeZone }).format(date);
const displayTime = (at) => new Date(at).toLocaleString("id-ID", { timeZone });

function FormFields({ fields, values, onChange, mappings, lockedAccession }) {
  return <div className="mwl-fields">
    {fields.map(([key, label, type]) => (
      <label key={key}>{label}
        {key === "modality" || (key === "procedureCode" && mappings) ? (
          <select value={values[key] || ""} onChange={(event) => onChange(key, event.target.value)}>
            <option value="">Pilih</option>
            {(key === "modality" ? MODALITIES : mappings.map((entry) => entry.procedureCode))
              .map((value) => <option key={value}>{value}</option>)}
          </select>
        ) : (
          <input type={type || "text"} step={type === "time" ? "1" : undefined}
            value={values[key] || ""} onChange={(event) => onChange(key, event.target.value)}
            readOnly={key === "accessionNumber" && lockedAccession} />
        )}
      </label>
    ))}
  </div>;
}

export default function RadiologyWorklistPage() {
  const [data, setData] = useState({ orders: [], mappings: [], observations: [] });
  const [filters, setFilters] = useState({ date: worklistDate(), modality: "", location: "", status: "" });
  const [editor, setEditor] = useState(null);
  const [mapping, setMapping] = useState(null);
  const [target, setTarget] = useState("");
  const [finding, setFinding] = useState({ target: "", at: "", status: "SUCCESS" });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    axios.get(API, { signal: controller.signal }).then(({ data }) => setData(data))
      .catch((err) => { if (!axios.isCancel(err)) setError("Gagal memuat antrean MWL."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  async function run(operation, success, onSuccess) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await operation();
      if (onSuccess) onSuccess();
      setNotice(typeof success === "function" ? success(response.data) : success);
    } catch (err) {
      const details = err.response?.data;
      setError(details?.error || (details?.failed
        ? `Housekeeping menghapus ${details.removed} file. ${details.failed} file gagal diperiksa atau dihapus.`
        : err.message));
    } finally {
      try {
        setData((await axios.get(API)).data);
      } catch {
        setError((previous) => [previous, "Gagal memuat ulang antrean."].filter(Boolean).join(" "));
      }
      setBusy(false);
    }
  }

  function edit(action, order = {}) {
    setEditor({ action, order, values: { ...order } });
  }

  function changeOrderField(key, value) {
    const selected = key === "procedureCode" && data.mappings.find((entry) => entry.procedureCode === value);
    const prefill = selected && {
      modality: selected.modality, aet: selected.stationAet, room: selected.room, procedureDesc: selected.procedureDesc,
    };
    setEditor({ ...editor, values: { ...editor.values, ...prefill, [key]: value } });
  }

  function orderAction(order, action, values = {}) {
    return axios.post(`${API}/orders/${order.orderId}/${action}`, values);
  }

  const visibleOrders = data.orders.filter((order) =>
    (!filters.date || (order.scheduleDate || worklistDate(new Date(order.createdAt))).replace(/-/g, "") === filters.date.replace(/-/g, "")) &&
    (!filters.modality || order.modality === filters.modality) &&
    (!filters.status || order.status === filters.status) &&
    (!filters.location || [order.room, order.aet].some((value) =>
      value?.toLowerCase().includes(filters.location.toLowerCase()))));

  return <main className="mwl-manager" aria-busy={busy || loading}>
    <nav><Link to="/dashboard">Dashboard</Link> <Link to="/worklist-simulator">Simulator MWL</Link></nav>
    <h1>Worklist Manager</h1>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <fieldset disabled={busy || loading} className="mwl-main">
      <section>
        <h2>Antrean radiologi</h2>
        <div className="mwl-toolbar">
          <button type="button" onClick={() => setEditor({
            action: "create", order: {}, values: { scheduleDate: filters.date || worklistDate() },
          })}>Buat order sintetis</button>
          <button type="button" onClick={() => run(async () => ({}), "")}>Muat ulang</button>
        </div>
        <div className="mwl-fields">
          <label>Tanggal<input type="date" value={filters.date} onChange={(event) => setFilters({ ...filters, date: event.target.value })} /></label>
          <label>Modalitas<select value={filters.modality} onChange={(event) => setFilters({ ...filters, modality: event.target.value })}>
            <option value="">Semua</option>{MODALITIES.map((item) => <option key={item}>{item}</option>)}
          </select></label>
          <label>Ruangan / AET<input value={filters.location} onChange={(event) => setFilters({ ...filters, location: event.target.value })} /></label>
          <label>Status<select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}>
            <option value="">Semua</option>{STATUSES.map((item) => <option key={item}>{item}</option>)}
          </select></label>
        </div>
        {editor && <form onSubmit={(event) => {
          event.preventDefault();
          const { action, order, values } = editor;
          const submit = action === "create" ? () => axios.post(`${API}/orders`, values)
            : () => orderAction(order, action, values);
          run(submit, `${ACTION_LABELS[action]} berhasil.`, () => setEditor(null));
        }}>
          <h3>{ACTION_LABELS[editor.action]}</h3>
          <FormFields fields={editor.action === "create" ? [...DEMOGRAPHICS, ...SCHEDULE]
            : editor.action === "demographics" ? DEMOGRAPHICS : SCHEDULE}
            values={editor.values} onChange={changeOrderField} mappings={data.mappings}
            lockedAccession={editor.order.status === "SCHEDULED"} />
          <div className="mwl-toolbar">
            <button type="submit">Simpan</button>
            <button type="button" onClick={() => setEditor(null)}>Tutup</button>
          </div>
        </form>}
        <div className="mwl-table"><table>
          <thead><tr>{["Pasien", "Accession", "Jadwal", "Ruangan / AET", "Status", "Aksi"].map((label) =>
            <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{visibleOrders.map((order) => {
            const missing = REQUIRED.filter((field) => !order[field]);
            const actions = order.status === "PENDING" ? ["demographics", "schedule", "cancel"]
              : order.status === "SCHEDULED" ? ["demographics", "reschedule", "regenerate", "complete", "cancel"] : [];
            return <tr key={order.orderId}>
              <td>{order.patientName || "Nama kosong"}<small>{order.patientID}</small></td>
              <td>{order.accessionNumber || "Kosong"}</td>
              <td>{order.scheduleDate || "Belum dijadwalkan"}<small>{order.scheduleTime} {order.modality}</small></td>
              <td>{[order.room, order.aet].filter(Boolean).join(" / ")}</td>
              <td>{order.status}{missing.length > 0 && <small className="mwl-warning">Belum lengkap · {missing.join(", ")}</small>}</td>
              <td>
                <div className="mwl-toolbar">
                  {order.pending ? <button type="button" onClick={() =>
                    run(() => orderAction(order, order.pending.action), "Operasi tertunda berhasil.")}>
                    Ulangi {ACTION_LABELS[order.pending.action]}
                  </button> : actions.map((action) => <button type="button" key={action} onClick={() => {
                    if (["demographics", "schedule", "reschedule"].includes(action)) edit(action, order);
                    else if (action === "regenerate" || window.confirm(`${ACTION_LABELS[action]} untuk order ini?`)) {
                      run(() => orderAction(order, action), `${ACTION_LABELS[action]} berhasil.`);
                    }
                  }}>{ACTION_LABELS[action]}</button>)}
                </div>
                {order.audit.length > 0 && <details><summary>Audit demografi</summary>
                  <ul>{order.audit.map((entry, index) => <li key={index}>{displayTime(entry.at)}
                    <ul>{entry.changes.map(({ field, before, after }) =>
                      <li key={field}>{field} · {before || "kosong"} → {after || "kosong"}</li>)}</ul>
                  </li>)}</ul>
                </details>}
              </td>
            </tr>;
          })}</tbody>
        </table></div>
        {!visibleOrders.length && <p>{loading ? "Memuat antrean…" : "Tidak ada order untuk filter saat ini."}</p>}
      </section>
      <section>
        <h2>Master Mapping Tindakan</h2>
        <button type="button" onClick={() => setMapping({})}>Tambah mapping</button>
        <ul>{data.mappings.map((entry) => <li key={entry.procedureCode}>
          <button type="button" onClick={() => setMapping(entry)}>Edit {entry.procedureCode}</button>
          {" "}{entry.procedureDesc} · {entry.modality} · {entry.room} · {entry.stationAet}
        </li>)}</ul>
        {mapping && <form onSubmit={(event) => {
          event.preventDefault();
          if (!mapping.procedureCode?.trim()) { setError("Kode tindakan wajib diisi."); return; }
          run(() => axios.put(`${API}/mappings/${encodeURIComponent(mapping.procedureCode.trim())}`, mapping),
            "Mapping disimpan.", () => setMapping(null));
        }}>
          <FormFields fields={MAPPING} values={mapping} onChange={(key, value) => setMapping({ ...mapping, [key]: value })} />
          <div className="mwl-toolbar"><button type="submit">Simpan mapping</button>
            <button type="button" onClick={() => setMapping(null)}>Tutup</button></div>
        </form>}
      </section>
      <section>
        <h2>Monitoring DICOM</h2>
        <form className="mwl-toolbar" onSubmit={(event) => {
          event.preventDefault();
          run(() => axios.post(`${API}/echo`, { target }), "C-ECHO berhasil.");
        }}>
          <label>ID modalitas di Orthanc<input required value={target} onChange={(event) => setTarget(event.target.value)} /></label>
          <button type="submit">Jalankan C-ECHO</button>
        </form>
        <p>C-FIND dicatat dari log Orthanc setelah query oleh modalitas. Pembacaan daftar melalui /mwl/get-mwl hanya memeriksa daftar aplikasi.</p>
        <form className="mwl-toolbar" onSubmit={(event) => {
          event.preventDefault();
          run(() => axios.post(`${API}/find-observations`, {
            ...finding, at: new Date(`${finding.at}+07:00`).toISOString(),
          }), "Observasi C-FIND disimpan.");
        }}>
          <label>AET pemanggil<input required maxLength={16} value={finding.target} onChange={(event) =>
            setFinding({ ...finding, target: event.target.value })} /></label>
          <label>Waktu log (WIB)<input required type="datetime-local" value={finding.at} onChange={(event) =>
            setFinding({ ...finding, at: event.target.value })} /></label>
          <label>Hasil<select value={finding.status} onChange={(event) => setFinding({ ...finding, status: event.target.value })}>
            <option value="SUCCESS">Berhasil</option><option value="FAILED">Gagal</option>
          </select></label>
          <button type="submit">Catat C-FIND</button>
        </form>
        {!data.observations.some((entry) => entry.protocol === "C-FIND") && <p>Belum ada observasi C-FIND.</p>}
        {data.observations.length > 0 && <ul>{data.observations.map((entry) => <li key={`${entry.protocol}-${entry.target}`}>
          {entry.protocol} · {entry.target} · {entry.status} · {displayTime(entry.at)} WIB · {entry.source}
        </li>)}</ul>}
        <button type="button" onClick={() => run(() => axios.post(`${API}/housekeeping`),
          ({ removed }) => `Housekeeping menghapus ${removed} file kedaluwarsa.`)}>Jalankan housekeeping</button>
      </section>
    </fieldset>
  </main>;
}
