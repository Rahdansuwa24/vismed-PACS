# Dokumentasi VisMed PACS

Mulai dari [panduan instalasi](installation/INSTALLATION_GUIDE.md) untuk topologi saat ini: lima container Compose dan dua layanan host VM. Untuk konfigurasi Compose, volume, Nginx host, migrasi, dan registrasi modality, lihat [panduan Docker Compose](../infra/docker/README.md).

## Dokumen aktif

| Folder | Dokumen | Isi |
| :--- | :--- | :--- |
| `installation/` | [Panduan instalasi](installation/INSTALLATION_GUIDE.md) | Topologi dan environment development, staging, production |
| `deployment/` | [Rencana deployment forwarder](deployment/forwarder_deployment_plan.md) | Skenario PC alat ECG dan penyesuaian terhadap Compose VM |
| `architecture/` | [Keandalan Vision](architecture/peningkatan_keandalan_vision.md) | Catatan riset dan status pilar model AI |
| `models/` | [Daftar model](models/listing_model.md) | Inventaris model Vision |
| `prd/` | [Frontend Windows](prd/PRD-01_Windows_Frontend.md), [Backend VM](prd/PRD-02_VM_Backend.md), [Integrasi ECG](prd/PRD_Integrasi_ECG_Orthanc.md) | Kebutuhan dan konteks desain; beberapa skenario historis mendahului Compose saat ini |

README tiap modul tetap berada pada direktori modulnya. Untuk instruksi deployment terkini, utamakan panduan instalasi dan Docker Compose di atas.
