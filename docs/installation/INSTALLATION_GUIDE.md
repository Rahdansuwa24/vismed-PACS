# Panduan Instalasi VisMed PACS

Panduan ini mengikuti `docker-compose.yml` di root repository. Detail volume, pintu masuk Nginx container, migrasi, dan registrasi modality ada di [panduan Docker Compose](../../infra/docker/README.md).

## Topologi 8 container

| Layanan | Lokasi | Port dan akses |
| :--- | :--- | :--- |
| `orthanc` (`orthancteam/orthanc:26.11.1`) | Container `vismed-orthanc` | HTTP `127.0.0.1:8042`; DICOM `4242` pada host VM |
| `postgres-pacs` (`postgres:16-alpine`) | Indeks Orthanc dan database aplikasi | Internal `postgres-pacs:5432` |
| `ohif` | Container `vismed-ohif` dengan Nginx untuk aset statis | Internal `ohif:8080`; host `127.0.0.1:8080` |
| `ecg-forwarder` | Container `vismed-ecg-forwarder` | FTP host `21` → container `2121`; pasif `60000-60010` |
| `backend-vismed` | Container | `127.0.0.1:3000` |
| `frontend` | Container Nginx yang menyajikan build React dan menjadi pintu masuk browser | `${FRONTEND_PORT:-80}` pada semua antarmuka host → container `80` |
| `dicom-gateway` | Container `vismed-dicom-gateway` termasuk MCP via stdio | `127.0.0.1:4000` |
| `ai-vision-service` | Container `vismed-ai-vision` | `127.0.0.1:5000` |

Nginx frontend menyajikan SPA dan aset OHIF. Ia meneruskan `/auth`, `/pacs`, `/mwl`, `/ai`, `/simulate`, dan `/dicom-web` ke backend untuk otorisasi. API gateway dan MCP hanya digunakan dari jaringan internal atau loopback host. Backend menghubungi `orthanc:8042` dan `dicom-gateway:4000` di jaringan Compose.

### Pemetaan menurut fase

| Fase | Alamat browser | Koneksi internal dan jaringan |
| :--- | :--- | :--- |
| Development lokal | `http://127.0.0.1/`, OHIF `http://127.0.0.1/ohif/`; jika port 80 bentrok, setel `FRONTEND_PORT=8081`, tambahkan `:8081` pada URL browser dan `OHIF_VIEWER_URL` | Delapan container Compose pada host pengembang. |
| Staging VM | `http://<STAGING_VM_IP>/` dan `/ohif/` melalui frontend port `80`, tanpa SSH tunnel | Delapan container berjalan di VM staging. Port `80/tcp` harus dapat dijangkau PC melalui jaringan dan firewall; DICOM `4242`, FTP `21`, dan rentang pasif dibatasi ke jaringan alat. |
| Production VM | `http://<PROD_VM_IP>/` sampai HTTPS container dikonfigurasi; setelah itu `https://<DOMAIN_RS>/` | Topologi sama; data dan model pada disk persisten host. HTTP Orthanc `8042`, OHIF `8080`, dan backend `3000` tetap terikat loopback VM. |

Port `5173` hanya untuk Vite ketika frontend dikembangkan terpisah. Rincian binding dan proxy ada di [panduan Docker Compose](../../infra/docker/README.md).

## Environment per direktori

Salin contoh hanya untuk instalasi baru. Pada instalasi berjalan, tambahkan variabel ke konfigurasi lokal yang sudah ada. Jangan commit file `.env`, kredensial, URL SIMRS, atau data pasien.

### Root `.env` untuk Compose

Mulai dari `.env.docker.example`. Compose membaca `ORTHANC_USERNAME` dan `ORTHANC_PASSWORD` untuk autentikasi Orthanc dan backend. `OHIF_BUILD_DIR` menunjuk build statis OHIF di host (termasuk aset `/ohif/logo-app/vismed-logo.png`), sedangkan konfigurasi runtime-nya ditimpa oleh `infra/docker/ohif/app-config.js` (`whiteLabeling` VISMED, ekstensi video/PDF, dan `bulkDataURI` dinamis); ubah konfigurasi OHIF di file repo tersebut lalu `docker compose restart ohif`. `OHIF_VIEWER_URL` harus dapat dibuka browser: `http://<STAGING_VM_IP>/ohif/viewer` pada staging, atau `https://<DOMAIN_RS>/ohif/viewer` setelah HTTPS production siap. Jangan gunakan `127.0.0.1` untuk browser PC pengguna. `FRONTEND_PORT` menentukan port frontend yang terbuka di jaringan (default `80`); setel `8081` bila port 80 bentrok di development lokal. `REQUEST_BODY_LIMIT` (default `50mb`) dan `MAX_VIDEO_UPLOAD_BYTES` (default `524288000`, 500 MiB) diteruskan ke backend. Proxy Nginx memberi ruang untuk overhead multipart sebesar 512 MiB.

`ORTHANC_DB_DIR`, `FTP_INCOMING_DIR`, dan `WORKLIST_DIR` adalah path **host** untuk bind mount Compose. Default relatifnya `./data/orthanc-db`, `./data/ftp_incoming`, dan `./data/worklists`. Di staging dan production, gunakan direktori persisten di luar checkout; untuk production disarankan disk atau partisi data terpisah seperti `/mnt/pacs-data/...`. Buat ketiga direktori lebih dahulu dengan `mkdir -p` sebagai user non-root (`pacs`) dan atur izin sebelum `docker compose up -d`, agar Docker tidak membuatnya sebagai `root:root`. Gateway (UID 1000) menulis ke `WORKLIST_DIR` dan Orthanc membacanya secara read-only di `/var/lib/orthanc/worklists`.

### `apps/backend-vismed/.env`

Contoh di `apps/backend-vismed/.env.example` berlaku bila backend dijalankan langsung di host. Variabelnya mencakup `PORT`, `NODE_ENV`, `PACS_URL`, `OHIF_VIEWER_URL`, `ORTHANC_USERNAME`, `ORTHANC_PASSWORD`, `ORTHANC_URL`, `ENDPOINT`, `DICOM_EXTRACTOR_URL`, `DICOM_ANALYSIS_URL`, `DICOM_BRIDGE_URL`, `VISMED_AI_URL`, `OLLAMA_HOST`, `OLLAMA_MODEL`, `OLLAMA_TIMEOUT_MS`, `OLLAMA_NUM_PREDICT`, dan opsi `DICOM_CONTEXT_*`. `REQUEST_BODY_LIMIT` dan `MAX_VIDEO_UPLOAD_BYTES` mengatur batas request dan video.

Pada Compose, backend **tidak** memuat file `.env` ini melalui `env_file`: `docker-compose.yml` memasok URL internal dan batas upload melalui `environment` serta root `.env`. Jadi, di staging dan production atur `OHIF_VIEWER_URL`, kredensial Orthanc, dan batas upload di root `.env`. Compose menyetel `PACS_URL` dan `ORTHANC_URL` ke `http://orthanc:8042`, URL gateway ke `http://dicom-gateway:4000`, serta callback `VISMED_AI_URL` di dalam backend ke `http://backend-vismed:3000/ai/dicom-analysis`.

### DICOM Gateway

Compose memasok konfigurasi gateway dari root. FFmpeg, DCMTK, Python dan MCP tersedia di image. Gateway memakai `orthanc:8042` untuk HTTP, `orthanc:4242` untuk DIMSE, `ai-vision-service:5000` untuk Vision dan `backend-vismed:3000` untuk callback.

Orthanc mendaftarkan `MCPSCU` melalui Lua saat startup. Lihat [registrasi modality](../../infra/docker/README.md#4-registrasi-modality-dicom-orthancjson) untuk izin query dan pengaturan jaringan.

### `apps/forwarder/.env` tanpa nilai SIMRS

Compose membaca file ini sebagai `env_file`. Salin `apps/forwarder/.env.example`, lalu atur `FTP_HOST`, `FTP_PORT=2121`, `FTP_USERNAME`, `FTP_PASSWORD`, `FTP_ROOT=/data/edan_incoming`, `FTP_PASSIVE_PORTS=60000-60010`, `FTP_MASQUERADE_ADDRESS=<PROD_VM_IP>` (IP staging pada staging), `ORTHANC_URL=http://orthanc:8042`, `ORTHANC_USERNAME`, `ORTHANC_PASSWORD`, `ORTHANC_RETRIES`, serta `BACKEND_URL=http://backend-vismed:3000` untuk heartbeat dan log bila digunakan. `HEARTBEAT_SECONDS`, `PROCESSING_WORKERS`, `STATION_NAME`, `DICOM_AET`, dan `DICOM_INSTITUTION_NAME` menyesuaikan operasional. Port FTP host `21` dipetakan ke `2121` di container; `FTP_INCOMING_DIR` pada root `.env` dipasang sebagai `/data/edan_incoming`.

Variabel integrasi SIMRS ada di contoh forwarder; isi endpoint dan kredensial hanya pada konfigurasi lokal yang terlindungi. Untuk forwarder pada PC alat yang terpisah, lihat [rencana deployment forwarder](../deployment/forwarder_deployment_plan.md).

### AI Vision dan frontend

Atur `VISION_MODEL_DIR` di root ke direktori berisi `<domain>/model.onnx` yang dapat dibaca UID 1000. Compose memasangnya di `/app/models:ro`. Default `VISION_PRELOAD_MODELS=false` dan `VISION_MAX_LOADED_MODELS=2` memuat sesi sesuai permintaan. `VISION_MAX_FILES` dan `VISION_MAX_FILE_BYTES` membatasi input. Frontend memakai aset statis Vite dan proxy Nginx.

## PostgreSQL dan upgrade deployment

Siapkan `POSTGRES_DATA_DIR`, tiga password terpisah untuk admin PostgreSQL,
role Orthanc, dan role backend sesuai `.env.docker.example`. Isi
`VISMED_STUDY_HOOK_TOKEN` jika akan mengaktifkan penyelesaian otomatis.
Berkas DICOM tetap berada pada direktori `ORTHANC_DB_DIR`.
Untuk upgrade dari SQLite atau store JSON, ikuti prosedur cutover dan rollback
sebelum menyalakan stack baru. `VISMED_AUTO_COMPLETE` dapat diaktifkan setelah
uji sintetis per modalitas. [Panduan migrasi PostgreSQL](../../infra/docker/README.md#6-postgresql-dan-migrasi-dari-tahap-1)

## Bootstrap akun dan viewer

Isi `VISMED_VIEWER_SECRET` (minimal 32 byte), `VISMED_INTERNAL_TOKEN`, dan
`VISMED_SR_SERVICE_TOKEN` dengan nilai terpisah dari penyimpanan rahasia.
Setel `VISMED_PUBLIC_ORIGIN` ke origin HTTPS yang diakses browser, termasuk
port bila perlu. Biarkan `VISMED_SECURE_COOKIES=true` pada deployment.
Forwarder di luar Compose perlu `VISMED_INTERNAL_TOKEN` yang sama dengan
backend untuk heartbeat dan log.

Setelah backend siap, buat ADMIN pertama dari terminal tepercaya yang
meneruskan password melalui stdin. [Prosedur akun dan OHIF](../../infra/docker/ohif/README.md)

## Urutan pemasangan VM

1. Siapkan direktori data Orthanc (`ORTHANC_DB_DIR`), FTP (`FTP_INCOMING_DIR`), dan worklist (`WORKLIST_DIR`) dengan `mkdir -p` sebagai user non-root sebelum Compose dijalankan. Untuk production gunakan disk atau partisi data terpisah, misalnya `/mnt/pacs-data/...`. Siapkan build OHIF dan direktori model Vision.
2. Jika Orthanc standalone terpasang pada VM yang sama, hentikan dan nonaktifkan sebelum Compose agar port `4242` dan `8042` tidak bentrok dengan `vismed-orthanc`: `sudo systemctl disable --now orthanc`. Periksa bahwa port tersebut bebas.
3. Siapkan root `.env` dari `.env.docker.example` serta `apps/forwarder/.env` dari contohnya. Pada staging setel `FRONTEND_PORT=80` dan `OHIF_VIEWER_URL=http://<STAGING_VM_IP>/ohif/viewer`; pada production gunakan IP VM sampai HTTPS siap, kemudian `https://<DOMAIN_RS>/ohif/viewer`. Gunakan direktori data persisten sesuai fase.
4. Build dengan `docker compose build`. Saat cutover hentikan gateway host lama (`sudo systemctl disable --now dicom-gateway.service` jika memakai systemd) dan `sudo systemctl disable --now onnx-vision.service`. Pastikan port 4000 dan 5000 bebas.
5. Untuk instalasi baru, dari **root repository** jalankan `docker compose up -d --build`, lalu periksa `docker compose ps`. Untuk migrasi dari Nginx host, jalankan `sudo systemctl disable --now nginx` dan `docker compose up -d` saat cutover port 80. Langkah terperinci ada di [panduan Docker Compose](../../infra/docker/README.md).
6. Pastikan port `80/tcp` VM terbuka pada jaringan dan firewall. Dari browser PC tanpa SSH tunnel, uji `/`, `/ohif/`, refresh SPA, DICOMweb, MWL, healthcheck gateway dan Vision, serta alur ECG dan upload dengan data sintetis. Periksa batas upload pada Nginx frontend dan backend.

Untuk HTTPS production nantinya, tambahkan pemetaan `443:443` dan mount sertifikat TLS pada container frontend, blok server `listen 443 ssl` dalam `apps/frontend/nginx.conf`, serta tentukan pengalihan HTTP ke HTTPS. Jangan arahkan browser ke `https://<DOMAIN_RS>` sebelum konfigurasi TLS container siap.

Untuk validasi Compose tanpa membuka file `.env` aktif, gunakan prosedur file sintetis di [panduan Docker Compose](../../infra/docker/README.md).
