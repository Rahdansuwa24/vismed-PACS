export const PORTAL_GATEWAYS = [
  {
    id: "vismed",
    title: "VisMed",
    subtitle: "Platform Klinis & AI",
    description:
      "Workspace pencitraan medis, worklist radiologi, konversi video, dan VisMed AI.",
    statusBadge: "Aktif",
    statusTone: "live",
    path: "/vismed",
    interactive: true,
  },
  {
    id: "ohif",
    title: "OHIF",
    subtitle: "Penampil DICOM Web",
    description: "Penampil citra radiologi DICOM berbasis web.",
    statusBadge: "Aktif",
    statusTone: "live",
    path: "/ohif/",
    interactive: true,
    external: true,
  },
  {
    id: "orthanc",
    title: "Orthanc",
    subtitle: "Server Arsip PACS",
    description: "Server penyimpanan DICOM pada jaringan lokal VM.",
    statusBadge: "Local Network VM · Belum Publik",
    statusTone: "local",
    path: "",
    interactive: false,
  },
];
