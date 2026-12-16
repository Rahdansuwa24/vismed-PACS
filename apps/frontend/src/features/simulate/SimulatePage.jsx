import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import "./simulate.css";
import SimulateForm from "./components/SimulateForm";
import SimulateHeader from "./components/SimulateHeader";
import SimulateStatus from "./components/SimulateStatus";

const initialForm = {
  patientName: "",
  patientID: "",
  birthDate: "",
  sex: "M",
  accessionNumber: "",
  procedureDesc: "CT THORAX",
  scheduleDate: "",
  scheduleTime: "",
  modality: "CT",
  aet: "MODALITY1",
};

export default function SimulatePage() {
  const navigate = useNavigate();
  const [form, setForm] = useState(initialForm);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const activeRequest = useRef(null);

  useEffect(() => () => activeRequest.current?.abort(), []);

  const updateForm = (event) => {
    const { name, value } = event.target;
    setForm((current) => ({ ...current, [name]: value }));
  };

  const submitForm = async (event) => {
    event.preventDefault();
    if (loading) return;

    const controller = new AbortController();
    activeRequest.current = controller;
    setLoading(true);
    setResult(null);
    setError("");

    try {
      const response = await axios.post("/simulate/kirim-mwl", form, {
        signal: controller.signal,
      });
      setResult(response.data);
    } catch (err) {
      if (!controller.signal.aborted) {
        const message = err.response?.data?.error || err.message || "Gagal mengirim MWL";
        setError(typeof message === "string" ? message : JSON.stringify(message));
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
      if (activeRequest.current === controller) activeRequest.current = null;
    }
  };

  return (
    <div className="sim-page">
      <SimulateHeader onBack={() => navigate("/vismed")} />

      <main className="sim-content">
        <SimulateForm
          form={form}
          loading={loading}
          updateForm={updateForm}
          submitForm={submitForm}
        />

        <SimulateStatus result={result} error={error} />
      </main>
    </div>
  );
}
