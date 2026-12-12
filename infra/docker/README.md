# VisMed PACS dengan Docker Compose

Compose menjalankan `orthanc`, `ohif`, `ecg-forwarder`, `backend-vismed`,
dan `frontend`. DICOM gateway tetap berjalan di host VM pada port 4000 dan AI
Vision pada port 5000. Pertahankan FFmpeg, DCMTK, Python, dan `WORKLIST_DIR`
di host untuk gateway.

## 1. Persiapan Folder & Environment di VM (`~/servers`)

Buat direktori volume terlebih dahulu dengan user non-root (`pacs`, UID/GID `1000:1000`) sebelum menyalakan container agar tidak terjadi `PermissionError`:

```bash
mkdir -p /home/pacs/pacs-data/orthanc-db /home/pacs/pacs-data/ftp_incoming /home/pacs/pacs-data/worklists
cd ~/servers
cp .env.docker.example .env
cp apps/forwarder/.env.example apps/forwarder/.env
```

Gunakan perintah salin di atas hanya untuk instalasi baru. Pada VM yang sudah
berjalan, tambahkan pengaturan yang diperlukan ke konfigurasi yang ada.

Lalu isi:
- `~/servers/.env`: `ORTHANC_USERNAME`, `ORTHANC_PASSWORD`, `OHIF_BUILD_DIR=/var/www/html/ohif`, `ORTHANC_DB_DIR=/home/pacs/pacs-data/orthanc-db`, `FTP_INCOMING_DIR=/home/pacs/pacs-data/ftp_incoming`, `WORKLIST_DIR=/home/pacs/pacs-data/worklists`
- `~/servers/apps/forwarder/.env`:
  - `FTP_PORT=2121` (dipetakan ke port host `21:2121`)
  - `FTP_ROOT=/data/edan_incoming`
  - `FTP_PASSIVE_PORTS=60000-60010`
  - `FTP_MASQUERADE_ADDRESS=<IP_VM>`
  - `ORTHANC_URL=http://orthanc:8042`
  - `BACKEND_URL=http://backend-vismed:3000` untuk heartbeat dan log ECG (opsional).

Setel `OHIF_VIEWER_URL` ke URL HTTPS OHIF yang bisa dibuka browser.
`PACS_URL` dan `ORTHANC_URL` backend memakai `http://orthanc:8042` di
jaringan Compose. Gateway di host tetap dapat mengakses Orthanc melalui
`http://127.0.0.1:8042` dan backend melalui callback
`http://127.0.0.1:3000/ai/dicom-analysis`. Jika gateway host memakai
`AI_CHATBOT_URL` sebagai callback cadangan, pastikan alamatnya tetap dapat
dijangkau dari host.

Frontend dan backend mengakses gateway melalui `host.docker.internal:4000`.
Pada Linux, pastikan gateway menerima koneksi pada antarmuka Docker yang
dipetakan oleh `host-gateway`. Izinkan port 4000 dari jaringan Compose yang
memerlukan akses dan batasi akses dari jaringan luar melalui firewall host.

## 2. Konfigurasi Nginx Host (`/etc/nginx/sites-available/default`)

Gunakan Nginx host sebagai pintu masuk HTTPS. Teruskan SPA dan prefix API
aplikasi ke frontend di `127.0.0.1:8081` (sesuaikan dengan `FRONTEND_PORT`).
Pertahankan route OHIF dan DICOMweb yang sudah ada.

```nginx
location / {
    proxy_pass http://127.0.0.1:8081;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 512m;
    proxy_read_timeout 720s;
    proxy_send_timeout 300s;
    proxy_request_buffering off;
    proxy_buffering off;
}

location = /ohif {
    return 301 /ohif/;
}

location /ohif/ {
    proxy_pass http://127.0.0.1:8080/ohif/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
}

location /dicom-web/ {
    proxy_pass http://127.0.0.1:8042/dicom-web/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    client_max_body_size 512m;
    # Jika Orthanc mengaktifkan basic auth dan OHIF tidak mengirim header login sendiri,
    # teruskan Authorization atau sesuaikan kebijakan akses Nginx sesuai standar keamanan RS.
}
```

## 3. Migrasi dan Verifikasi

Pada stack yang sudah berjalan, jalankan build terlebih dahulu. Hentikan
proses backend lama di port 3000 saat siap beralih, lalu arahkan route API
Nginx host yang lama ke frontend container agar tidak mengambil alih route baru.

```bash
docker compose config --quiet
docker compose build backend-vismed frontend
docker compose up -d backend-vismed frontend
docker compose ps
```

Untuk instalasi baru, siapkan volume Orthanc dan folder FTP, hentikan
Orthanc standalone bila memakai port 8042/4242 pada VM yang sama, kemudian
jalankan `docker compose up -d --build`.

Di staging, pastikan refresh pada `/convert-endos` memuat SPA. Gunakan data
sintetis untuk memeriksa `/pacs/ecg-status` (backend),
`/api/decode-dicom/health` (gateway host), callback AI, dan upload
multipart. Nginx mengizinkan total request 512 MiB, termasuk overhead
multipart untuk batas berkas video 500 MiB. Log ECG tersimpan di volume
`backend-ecg-logs`. Upload video dan chat memakai ruang sementara di
container backend. Gateway membutuhkan ruang sementara di host untuk
berkas video, hasil konversi, dan DICOM.

Untuk memvalidasi Compose tanpa membuka konfigurasi aktif, gunakan
`docker compose --env-file <file-sintetis> config --no-env-resolution --quiet`
dengan nilai uji nonrahasia untuk `ORTHANC_USERNAME` dan `ORTHANC_PASSWORD`.
Opsi `--no-env-resolution` mencegah pembacaan env file service ECG saat
validasi.

## 4. Registrasi Modality DICOM (`orthanc.json`)

`infra/docker/orthanc/orthanc.json` sudah mengaktifkan `Worklists` (MWL `C-FIND`),
`DicomAet: "VISMED_ORTHANC"`, dan `DicomModalitiesInDatabase: true`.

- **Untuk pendaftaran deklaratif**, tambahkan alat ke `"DicomModalities"` di `orthanc.json`:
  ```json
  "DicomModalities": {
    "CT_MSCT_01": {
      "AET": "CT_AET",
      "Host": "192.168.10.21",
      "Port": 104,
      "AllowEcho": true,
      "AllowFindWorklist": true,
      "AllowStore": true,
      "AllowMove": true
    }
  }
  ```
- **Untuk penguncian Production** setelah seluruh alat terdaftar, ubah
  `"DicomCheckCalledAet": true`, `"DicomAlwaysAllowStore": false`, dan
  `"DicomAlwaysAllowFindWorklist": false`, lalu `docker compose restart orthanc`.
