import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import WorklistLayout from "./components/WorklistLayout";
import { FaIdCard, FaProjectDiagram } from "react-icons/fa";

function cleanValue(value) {
  const normalized = value == null ? "" : String(value).trim();
  return normalized === "-" || normalized === "undefined" || normalized === "null"
    ? ""
    : normalized;
}

function makeWorklistKey(row) {
  return cleanValue(row.spsId) ||
    cleanValue(row.accessionNumber) ||
    [row.id, row.date, row.time, row.modality].map(cleanValue).join("|");
}

function readProcessedPatients() {
  try {
    const saved = localStorage.getItem("processedPatients");
    const parsed = saved ? JSON.parse(saved) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    console.error("Gagal membaca status worklist tersimpan:", error.message);
    return {};
  }
}

function getErrorMessage(error) {
  const message = error.response?.data?.error || error.response?.data || error.message;
  return typeof message === "string" ? message : "Gagal mengirim MWL.";
}

const RadiologyWorklistPage = () => {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");
  const [isSelectActive, setIsSelectActive] = useState(false);
  const [selectedPatient, setSelectedPatient] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [processedPatients, setProcessedPatients] = useState(readProcessedPatients);

  const fetchWorklist = useCallback(async ({ signal, refresh = false } = {}) => {
    if (refresh) setRefreshing(true);
    else setLoading(true);

    try {
      const response = await axios.get("/mwl/get-mwl", { signal });
      if (!Array.isArray(response.data)) {
        throw new Error("Respons worklist tidak valid.");
      }

      const mapped = response.data.map((row) => {
        const registerDate = [cleanValue(row.date), cleanValue(row.time)]
          .filter(Boolean)
          .join(" ") || "-";
        const key = makeWorklistKey(row);

        return {
          worklistKey: key,
          registerDate,
          patientId: cleanValue(row.id) || "-",
          patientName: cleanValue(row.name) || "-",
          accession: cleanValue(row.accessionNumber) || "-",
          study: cleanValue(row.bodypart) ||
            `${cleanValue(row.modality) || "CT"} Examination`,
          radiologist: cleanValue(row.radiologist) || "-",
          room: cleanValue(row.room) || "-",
          sex: cleanValue(row.sex) || "-",
          dob: cleanValue(row.dob) || "-",
          modality: cleanValue(row.modality) || "CT",
          aet: cleanValue(row.aet) || "MODALITY1",
        };
      });

      mapped.sort((first, second) => {
        if (first.registerDate === "-" && second.registerDate === "-") return 0;
        if (first.registerDate === "-") return 1;
        if (second.registerDate === "-") return -1;
        return second.registerDate.localeCompare(first.registerDate);
      });

      setData(mapped);
      setError("");
      return mapped;
    } catch (requestError) {
      if (requestError.code !== "ERR_CANCELED") {
        console.error("Gagal menarik data worklist:", requestError.message);
        setError(getErrorMessage(requestError));
      }
      return null;
    } finally {
      if (!signal?.aborted) {
        if (refresh) setRefreshing(false);
        else setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchWorklist({ signal: controller.signal });
    return () => controller.abort();
  }, [fetchWorklist]);

  const handleSelectClick = () => {
    setIsSelectActive((previous) => {
      const next = !previous;
      if (!next) setSelectedPatient(null);
      return next;
    });
  };

  const handleSaveProcess = async (patient, processData) => {
    if (!patient || isSaving) return false;

    const [scheduleDate = "", scheduleTime = ""] = patient.registerDate.split(" ");
    const payload = {
      patientName: cleanValue(patient.patientName),
      patientID: cleanValue(patient.patientId),
      birthDate: cleanValue(patient.dob),
      sex: cleanValue(patient.sex) || "M",
      accessionNumber: cleanValue(patient.accession),
      procedureDesc: cleanValue(patient.study),
      scheduleDate: cleanValue(scheduleDate),
      scheduleTime: cleanValue(scheduleTime),
      modality: cleanValue(processData?.modality) || cleanValue(patient.modality) || "CT",
      aet: cleanValue(processData?.aet) || cleanValue(patient.aet) || "MODALITY1",
      technologist1: cleanValue(processData?.technologist1),
      technologist2: cleanValue(processData?.technologist2),
      room: cleanValue(processData?.room),
      radiologist: cleanValue(processData?.radiologist),
    };
    const requiredFields = [
      "patientName",
      "patientID",
      "birthDate",
      "accessionNumber",
      "scheduleDate",
      "scheduleTime",
    ];
    const missingFields = requiredFields.filter((field) => !payload[field]);

    if (missingFields.length) {
      setActionSuccess("");
      setActionError(`Metadata belum lengkap: ${missingFields.join(", ")}.`);
      return false;
    }

    setIsSaving(true);
    setActionError("");
    setActionSuccess("");

    try {
      await axios.post("/simulate/kirim-mwl", payload);

      const updated = { ...processedPatients, [patient.worklistKey]: true };
      setProcessedPatients(updated);
      let storageWarning = false;
      try {
        localStorage.setItem("processedPatients", JSON.stringify(updated));
      } catch (storageError) {
        console.error("Gagal menyimpan status worklist di browser:", storageError.message);
        storageWarning = true;
      }

      setIsSelectActive(false);
      setSelectedPatient(null);
      setActionSuccess(
        storageWarning
          ? "MWL berhasil dikirim, tetapi status proses tidak dapat disimpan di browser."
          : "MWL berhasil dikirim ke gateway.",
      );
      const refreshed = await fetchWorklist({ refresh: true });
      if (!refreshed) {
        setActionError("MWL berhasil dikirim, tetapi daftar worklist gagal diperbarui.");
      }
      return true;
    } catch (requestError) {
      console.error("Gagal mengirim MWL:", requestError.message);
      setActionError(getErrorMessage(requestError));
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const handleProcessClick = async () => {
    if (!selectedPatient) return false;

    const latestData = await fetchWorklist({ refresh: true });
    if (!latestData) return false;

    const latestPatient = latestData.find(
      (patient) => patient.worklistKey === selectedPatient.worklistKey,
    );
    if (!latestPatient) {
      setActionError("Pasien yang dipilih tidak ditemukan lagi di server.");
      setSelectedPatient(null);
      return false;
    }

    setSelectedPatient(latestPatient);
    setActionError("");
    return latestPatient;
  };

  return (
    <WorklistLayout
      title="Radiology Worklist"
      isSelectActive={isSelectActive}
      onSelectClick={handleSelectClick}
      selectedPatient={selectedPatient}
      onSaveProcess={handleSaveProcess}
      onProcessClick={handleProcessClick}
      onRefresh={() => fetchWorklist({ refresh: true })}
      isRefreshing={refreshing}
      isSaving={isSaving}
      actionError={actionError}
      actionSuccess={actionSuccess}
    >
      {loading ? (
        <div style={{ padding: "20px", textAlign: "center", color: "#94A3B8" }}>
          Memuat data worklist...
        </div>
      ) : error ? (
        <div role="alert" style={{ padding: "20px", textAlign: "center", color: "#EF4444" }}>
          Error: {error}
        </div>
      ) : data.length === 0 ? (
        <div style={{ padding: "20px", textAlign: "center", color: "#94A3B8" }}>
          Tidak ada data worklist yang tersedia.
        </div>
      ) : (
        <table className="genesysris-table">
          <thead>
            <tr>
              <th>Process</th>
              <th>Register Date</th>
              <th>Patient ID</th>
              <th>Patient Name</th>
              <th>Accession No</th>
              <th>Study</th>
              <th>Radiologist</th>
              <th>Room</th>
              <th>Sex</th>
              <th>DOB</th>
            </tr>
          </thead>
          <tbody>
            {data.map((row) => {
              const isSelected = selectedPatient?.worklistKey === row.worklistKey;
              const isProcessed = !!processedPatients[row.worklistKey];

              return (
                <tr
                  key={row.worklistKey}
                  onClick={() => {
                    if (isSelectActive) {
                      setSelectedPatient((previous) =>
                        previous?.worklistKey === row.worklistKey ? null : row,
                      );
                    }
                  }}
                  style={{
                    cursor: isSelectActive ? "pointer" : "default",
                    backgroundColor: isSelected ? "rgba(0, 212, 255, 0.15)" : undefined,
                    outline: isSelected ? "2px solid #00d4ff" : undefined,
                    outlineOffset: "-2px",
                  }}
                >
                  <td>
                    <div className="genesysris-process-icons">
                      <div className={`process-badge ${isProcessed ? "process-green" : ""}`}>
                        <FaIdCard />
                      </div>
                      <div
                        className={`process-badge ${
                          isProcessed ? "process-green" : "process-yellow"
                        }`}
                      >
                        <FaProjectDiagram />
                      </div>
                    </div>
                  </td>
                  <td>{row.registerDate}</td>
                  <td>{row.patientId}</td>
                  <td>{row.patientName}</td>
                  <td>{row.accession}</td>
                  <td>{row.study}</td>
                  <td>{row.radiologist}</td>
                  <td>{row.room}</td>
                  <td>{row.sex}</td>
                  <td>{row.dob}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </WorklistLayout>
  );
};

export default RadiologyWorklistPage;
