// import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import "./dashboard.css";

import {
  Video,
  Brain,
  ClipboardPlus,
  FolderHeart,
  ClipboardList,
  Activity,
} from "lucide-react";
import DashboardCardGrid from "./components/DashboardCardGrid";
import DashboardFooter from "./components/DashboardFooter";
import DashboardHero from "./components/DashboardHero";
import DashboardNavbar from "./components/DashboardNavbar";

const DashboardPage = () => {
  const navigate = useNavigate();

  const cards = [
    {
      icon: <ClipboardPlus className="vismedX_svg" size={28} />,
      title: "Simulasi MWL",
      tag: "DICOM .wl",
      desc: "Send patient metadata to create modality worklist simulation files",
      path: "/worklist-simulator",
    },
    {
      icon: <Video className="vismedX_svg" size={28} />,
      title: "Convert Video",
      tag: "Video Processing",
      desc: "Convert and process medical imaging videos with advanced compression and format support",
      path: "/convert-endos",
    },
    {
      icon: <Brain className="vismedX_svg" size={28} />,
      title: "VISMED AI",
      tag: "Intelligent Analysis",
      desc: "AI-powered diagnostic assistance and automated image analysis for enhanced accuracy",
      path: "/chat-ai",
    },
    {
      icon: <FolderHeart className="vismedX_svg" size={28} />,
      title: "Patient Examination Results",
      tag: "Patient Portal",
      desc: "Read-only patient portal for accessing radiology reports, DICOM images, and examination history securely",
      path: "/patient-viewer",
    },
    {
      icon: <ClipboardList className="vismedX_svg" size={28} />,
      title: "Radiology Worklist",
      tag: "Radiology",
      desc: "Manage radiology examination worklists, imaging studies, and workflow assignments efficiently",
      path: "/worklist-radiology",
    },
    {
      icon: <Activity className="vismedX_svg" size={28} />,
      title: "ECG Forwarder Monitor",
      tag: "ECG Integration",
      desc: "Monitor FTP file receipt, conversion progress, and transmission to Orthanc PACS & SIMRS",
      path: "/ecg-forwarder",
    },
  ];

  return (
    <div className="vismedX_container">
      <DashboardNavbar />
      <DashboardHero />
      <DashboardCardGrid cards={cards} navigate={navigate} />
      <DashboardFooter />
    </div>
  );
};

export default DashboardPage;
