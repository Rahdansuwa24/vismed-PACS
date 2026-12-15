import { ArrowLeft } from "lucide-react";
import logo from "../../../assets/vismed-logo.png";

const PatientAccessModal = ({
  patientIdInput,
  setPatientIdInput,
  handlePatientAccess,
  isLoading,
  error,
  onBack
}) => {
  return (
    <div className="pv-access-overlay">
      <div className="pv-access-modal">
        <img
          src={logo}
          alt="VisMed Logo"
          className="pv-access-logo"
        />

        <h2>Patient Access Verification</h2>

        <p className="pv-access-subtitle">
          Enter your Patient ID to access
          radiology examination results.
        </p>

        {error && <div className="pv-access-error">{error}</div>}

        {isLoading ? (
          <div className="pv-loading-container">
            <div className="pv-spinner"></div>
            <p className="pv-loading-text">
              Memuat dan mendekode citra PACS...
            </p>
          </div>
        ) : (
          <>
            <input
              type="text"
              placeholder="Enter Patient ID"
              value={patientIdInput}
              onChange={(e) =>
                setPatientIdInput(e.target.value)
              }
              className="pv-access-input"
              onKeyDown={(e) => {
                if (e.key === 'Enter') handlePatientAccess();
              }}
            />

            <button
              type="button"
              className="pv-access-button"
              onClick={handlePatientAccess}
            >
              Access Examination
            </button>
          </>
        )}

        <button
          type="button"
          className="pv-access-back"
          onClick={onBack}
        >
          <ArrowLeft size={15} />
          <span>Back to Dashboard</span>
        </button>

        <div className="pv-access-demo">
          <span className="pv-access-demo-title">Demo ID (Orthanc PACS)</span>
          <div className="pv-access-demo-grid">
            <button
              type="button"
              className="pv-access-demo-chip"
              onClick={() => setPatientIdInput('685420')}
            >
              <span className="pv-access-demo-label">US (OLGA AYU)</span>
              <span className="pv-access-demo-id is-teal">685420</span>
            </button>
            <button
              type="button"
              className="pv-access-demo-chip"
              onClick={() => setPatientIdInput('TCGA-50-6592')}
            >
              <span className="pv-access-demo-label">CT (Lung/PET)</span>
              <span className="pv-access-demo-id is-sky">TCGA-50-6592</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PatientAccessModal;
