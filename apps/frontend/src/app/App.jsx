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
import { AccountAdmin, StaffGate, StaffLogin, StaffViewerLaunch } from "../features/patient-viewer/StaffAccess";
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
          <Route path="/login" element={<StaffLogin />} />
          <Route path="/patient-viewer" element={<PatientViewerPage />} />
          <Route element={<StaffGate roles={["ADMIN"]} />}>
            <Route path="/admin/accounts" element={<AccountAdmin />} />
          </Route>
          <Route element={<StaffGate roles={["RADIOGRAPHER", "DOCTOR"]} />}>
            <Route path="/chat-ai" element={<ChatPage />} />
            <Route path="/vismed" element={<DashboardPage />} />
            <Route path="/dashboard" element={<Navigate to="/vismed" replace />} />
            <Route path="/modality" element={<ModalityPage />} />
            <Route path="/dicom-worklist" element={<DicomWorklistPage />} />
            <Route path="/dicom-viewer" element={<DicomViewerPage />} />
            <Route path="/ohif-launch" element={<StaffViewerLaunch />} />
            <Route path="/worklist" element={<RadiologyWorklistPage />} />
            <Route path="/ecg-forwarder" element={<EcgForwarderPage />} />
            <Route path="/worklist-radiology" element={<RadiologyWorklistPage />} />
            <Route path="/worklist-polyclinic" element={<PolyclinicWorklistPage />} />
          </Route>
          <Route element={<StaffGate roles={["RADIOGRAPHER"]} />}>
            <Route path="/convert-endos" element={<ConvertEndosPage />} />
            <Route path="/post-pacs" element={<Navigate to="/convert-endos" replace />} />
            <Route path="/worklist-simulator" element={<SimulatePage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </ThemeProvider>
  );
}

export default App;
