import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import ChatPage from "../features/chat/ChatPage";
import ConvertEndosPage from "../features/convert-endos/ConvertEndosPage";
import DashboardPage from "../features/dashboard/DashboardPage";
import DicomViewerPage from "../features/dicom-viewer/DicomViewerPage";
import DicomWorklistPage from "../features/dicom-worklist/DicomWorklistPage";
import EcgForwarderPage from "../features/ecg-forwarder/EcgForwarderPage";
import LandingPage from "../features/landing/LandingPage";
import ModalityPage from "../features/modality/ModalityPage";
import PatientViewerPage from "../features/patient-viewer/PatientViewerPage";
import SimulatePage from "../features/simulate/SimulatePage";
import PolyclinicWorklistPage from "../features/worklist/PolyclinicWorklistPage";
import RadiologyWorklistPage from "../features/worklist/RadiologyWorklistPage";
import { ThemeProvider } from "../context/ThemeContext";
import ThemeToggle from "../shared/components/ThemeToggle";

function ConditionalThemeToggle() {
  const { pathname } = useLocation();
  if (pathname === "/") {
    return null;
  }
  return <ThemeToggle />;
}

function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <ConditionalThemeToggle />
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/convert-endos" element={<ConvertEndosPage />} />
          <Route path="/post-pacs" element={<Navigate to="/convert-endos" replace />} />
          <Route path="/chat-ai" element={<ChatPage />} />
          <Route path="/vismed" element={<DashboardPage />} />
          <Route path="/dashboard" element={<Navigate to="/vismed" replace />} />
          <Route path="/modality" element={<ModalityPage />} />
          <Route path="/worklist-simulator" element={<SimulatePage />} />
          <Route path="/dicom-worklist" element={<DicomWorklistPage />} />
          <Route path="/dicom-viewer" element={<DicomViewerPage />} />
          <Route path="/patient-viewer" element={<PatientViewerPage />} />
          <Route path="/worklist" element={<RadiologyWorklistPage />} />
          <Route path="/ecg-forwarder" element={<EcgForwarderPage />} />
          <Route path="/worklist-radiology" element={<RadiologyWorklistPage />} />
          <Route path="/worklist-polyclinic" element={<PolyclinicWorklistPage />} />
        </Routes>
      </BrowserRouter>
    </ThemeProvider>
  );
}

export default App;
