# Panduan Instalasi VisMed PACS

Panduan ini mengikuti `docker-compose.yml` di root repository. Detail volume, Nginx host, migrasi, dan registrasi modality ada di [panduan Docker Compose](../../infra/docker/README.md).

## Topologi layanan

| Layanan | Lokasi | Port dan akses |
| :--- | :--- | :--- |
| `orthanc` (`orthancteam/orthanc:26.11.1`) | Container `vismed-orthanc` | HTTP `127.0.0.1:8042`; DICOM `4242` pada host VM |
| `ohif` | Container `vismed-ohif` | `127.0.0.1:8080/ohif/` |
| `ecg-forwarder` | Container `vismed-ecg-forwarder` | FTP host `21` → container `2121`; pasif `60000-60010` |
| `backend-vismed` | Container | `127.0.0.1:3000` |
| `frontend` | Container Nginx yang menyajikan build React | `127.0.0.1:${FRONTEND_PORT:-8081}` → container `80` |
| `dicom-gateway` | Proses host VM | `:4000`; container mengakses `host.docker.internal:4000` |
| `ai-vision-service` | Proses host VM | `:5000`; gateway host mengakses `127.0.0.1:5000` |

Nginx host menjadi pintu masuk HTTPS untuk browser. Ia meneruskan `/` ke frontend, `/ohif/` ke OHIF, dan `/dicom-web/` ke Orthanc. Nginx dalam container frontend meneruskan `/pacs`, `/mwl`, `/ai`, dan `/simulate` ke `backend-vismed:3000`; `/api` dan `/dicom-mcp` ke gateway di `host.docker.internal:4000`. Backend memakai nama service `orthanc:8042` pada jaringan Compose dan `host.docker.internal:4000` untuk gateway. `127.0.0.1` di dalam container menunjuk container itu sendiri, bukan host VM.

### Pemetaan menurut fase

| Fase | Alamat browser | Koneksi internal dan jaringan |
| :--- | :--- | :--- |
| Development lokal | `http://127.0.0.1:8081`, OHIF `http://127.0.0.1:8080/ohif/`; atau tunnel loopback ke VM uji | Lima container Compose pada host pengembang; gateway host `:4000`, Vision host `:5000`. Jika Compose dan proses host terpisah, sediakan rute container ke gateway. |
| Staging VM | `http://<STAGING_VM_IP>/` melalui Nginx host port `80`; tunnel loopback untuk uji terbatas | Compose dan dua proses host berada di VM staging. Akses DICOM `4242`, FTP `21`, dan rentang pasif dibatasi ke jaringan alat. |
| Production VM | `https://<DOMAIN_RS>` melalui Nginx host | Topologi sama; data dan model pada path persisten host. HTTP `8042`, `8080`, `3000`, dan frontend tetap terikat loopback VM. |

Port `5173` hanya untuk Vite ketika frontend dikembangkan terpisah. Rincian binding dan proxy ada di [panduan Docker Compose](../../infra/docker/README.md).

## Environment per direktori

Salin contoh hanya untuk instalasi baru. Pada instalasi berjalan, tambahkan variabel ke konfigurasi lokal yang sudah ada. Jangan commit file `.env`, kredensial, URL SIMRS, atau data pasien.

### Root `.env` untuk Compose

Mulai dari `.env.docker.example`. Compose membaca `ORTHANC_USERNAME` dan `ORTHANC_PASSWORD` untuk autentikasi Orthanc dan backend. `OHIF_BUILD_DIR` menunjuk build OHIF di host. `OHIF_VIEWER_URL` harus dapat dibuka browser: `http://<STAGING_VM_IP>/ohif/viewer` pada staging, atau `https://<DOMAIN_RS>/ohif/viewer` pada production. `FRONTEND_PORT` menentukan port loopback frontend (default `8081`). `REQUEST_BODY_LIMIT` (default `50mb`) dan `MAX_VIDEO_UPLOAD_BYTES` (default `524288000`, 500 MiB) diteruskan ke backend. Proxy Nginx perlu memberi ruang untuk overhead multipart, misalnya 512 MiB.

`ORTHANC_DB_DIR`, `FTP_INCOMING_DIR`, dan `WORKLIST_DIR` adalah path **host** untuk bind mount Compose. Default relatifnya `./data/orthanc-db`, `./data/ftp_incoming`, dan `./data/worklists`. Di staging dan production, gunakan direktori persisten di luar checkout, misalnya `/home/pacs/pacs-data/...`. Buat direktori dan atur izin sebelum menjalankan Compose. `WORKLIST_DIR` harus menunjuk direktori host yang **sama** pada root `.env` dan gateway host; container Orthanc membacanya secara read-only di `/var/lib/orthanc/worklists`.

### `apps/backend-vismed/.env`

Contoh di `apps/backend-vismed/.env.example` berlaku bila backend dijalankan langsung di host. Variabelnya mencakup `PORT`, `NODE_ENV`, `PACS_URL`, `OHIF_VIEWER_URL`, `ORTHANC_USERNAME`, `ORTHANC_PASSWORD`, `ORTHANC_URL`, `ENDPOINT`, `DICOM_EXTRACTOR_URL`, `DICOM_ANALYSIS_URL`, `DICOM_BRIDGE_URL`, `VISMED_AI_URL`, `OLLAMA_HOST`, `OLLAMA_MODEL`, `OLLAMA_TIMEOUT_MS`, `OLLAMA_NUM_PREDICT`, dan opsi `DICOM_CONTEXT_*`. `REQUEST_BODY_LIMIT` dan `MAX_VIDEO_UPLOAD_BYTES` mengatur batas request dan video.

Pada Compose, backend **tidak** memuat file `.env` ini melalui `env_file`: `docker-compose.yml` memasok URL internal dan batas upload melalui `environment` serta root `.env`. Jadi, di staging dan production atur `OHIF_VIEWER_URL`, kredensial Orthanc, dan batas upload di root `.env`. Compose menyetel `PACS_URL` dan `ORTHANC_URL` ke `http://orthanc:8042`, URL gateway ke `http://host.docker.internal:4000`, serta callback `VISMED_AI_URL` di dalam backend ke `http://127.0.0.1:3000/ai/dicom-analysis`.

### `apps/dicom-gateway/.env`

Gateway berjalan di host VM pada `PORT=4000`. Contohnya memuat `ORTHANC_URL`, `ORTHANC_USER`, `ORTHANC_PASS`, `AI_CHATBOT_URL`, `OLLAMA_HOST`, `DECODE_DICOM_PYTHON`, `DICOM_MCP_COMMAND`, `DICOM_MCP_ARGS`, dan `DICOM_MCP_CWD`. Di host yang sama, gunakan Orthanc `http://127.0.0.1:8042`, Vision `http://127.0.0.1:5000` (`VISION_SERVICE_URL` bila perlu), dan callback backend `http://127.0.0.1:3000/ai/chatbot`. `WORKLIST_DIR` menunjuk direktori host yang sama dengan root `.env`.

Setel `PYTHON_BIN` ke interpreter Python yang memiliki dependensi konversi video; jalur decode memakai `DECODE_DICOM_PYTHON` lebih dulu, lalu `PYTHON_BIN`. Pastikan FFmpeg dan DCMTK tersedia di host. Pada Linux, bind gateway ke antarmuka host yang dapat dijangkau `host.docker.internal` dari jaringan Compose dan batasi akses `:4000` dari jaringan luar dengan firewall.

### `apps/forwarder/.env` tanpa nilai SIMRS

Compose membaca file ini sebagai `env_file`. Salin `apps/forwarder/.env.example`, lalu atur `FTP_HOST`, `FTP_PORT=2121`, `FTP_USERNAME`, `FTP_PASSWORD`, `FTP_ROOT=/data/edan_incoming`, `FTP_PASSIVE_PORTS=60000-60010`, `FTP_MASQUERADE_ADDRESS=<PROD_VM_IP>` (IP staging pada staging), `ORTHANC_URL=http://orthanc:8042`, `ORTHANC_USERNAME`, `ORTHANC_PASSWORD`, `ORTHANC_RETRIES`, serta `BACKEND_URL=http://backend-vismed:3000` untuk heartbeat dan log bila digunakan. `HEARTBEAT_SECONDS`, `PROCESSING_WORKERS`, `STATION_NAME`, `DICOM_AET`, dan `DICOM_INSTITUTION_NAME` menyesuaikan operasional. Port FTP host `21` dipetakan ke `2121` di container; `FTP_INCOMING_DIR` pada root `.env` dipasang sebagai `/data/edan_incoming`.

Variabel integrasi SIMRS ada di contoh forwarder; isi endpoint dan kredensial hanya pada konfigurasi lokal yang terlindungi. Untuk forwarder pada PC alat yang terpisah, lihat [rencana deployment forwarder](../deployment/forwarder_deployment_plan.md).

### `apps/ai-vision-service/.env` dan frontend

AI Vision host menggunakan `VISION_MAX_FILES`, `VISION_MAX_FILE_BYTES`, dan `VISION_MODEL_DIR` dari `apps/ai-vision-service/.env.example`. Jalankan proses pada `:5000` dan simpan model di path host persisten. `apps/frontend` tidak memerlukan `.env` runtime untuk Compose: Vite dibangun menjadi berkas statis dan Nginx container mengarahkan request menurut path.

## Urutan pemasangan VM

1. Siapkan direktori data Orthanc, FTP, worklist, build OHIF, model Vision, dan runtime gateway di host. Samakan `WORKLIST_DIR` gateway dan root `.env`.
2. Jika Orthanc standalone terpasang pada VM yang sama, hentikan dan nonaktifkan sebelum Compose agar port `4242` dan `8042` tidak bentrok dengan `vismed-orthanc`: `sudo systemctl disable --now orthanc`. Periksa bahwa port tersebut bebas.
3. Siapkan root `.env` dari `.env.docker.example` serta `apps/forwarder/.env` dari contohnya. Pada staging gunakan HTTP dengan `<STAGING_VM_IP>` dan direktori data staging; pada production gunakan HTTPS dengan `<DOMAIN_RS>` dan `<PROD_VM_IP>` serta direktori data persisten production.
4. Jalankan AI Vision dan DICOM gateway sebagai layanan host yang dikelola proses VM. Pastikan gateway dapat mengakses Orthanc, Vision, callback backend, dan `WORKLIST_DIR`.
5. Dari **root repository**, jalankan `docker compose up -d --build`, lalu periksa `docker compose ps`. Konfigurasi Nginx host untuk HTTPS dan route sesuai [panduan Docker Compose](../../infra/docker/README.md).
6. Uji refresh SPA, OHIF dan DICOMweb, MWL, callback AI, serta alur ECG dan upload dengan data sintetis. Periksa batas upload pada Nginx host, Nginx frontend, dan backend.

Untuk validasi Compose tanpa membuka file `.env` aktif, gunakan prosedur file sintetis di [panduan Docker Compose](../../infra/docker/README.md).
