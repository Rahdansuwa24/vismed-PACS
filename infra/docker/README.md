# VisMed PACS dengan Docker Compose

Compose menjalankan `orthanc`, `ohif`, `ecg-forwarder`, `backend-vismed`,
dan `frontend`. DICOM gateway tetap berjalan di host VM pada port 4000 dan AI
Vision pada port 5000. Pertahankan FFmpeg, DCMTK, Python, dan `WORKLIST_DIR`
di host untuk gateway.

## 1. Persiapan Folder & Environment di VM (`~/servers`)

Buat direktori bind mount `ORTHANC_DB_DIR`, `FTP_INCOMING_DIR`, dan
`WORKLIST_DIR` terlebih dahulu sebagai user non-root (`pacs`, UID/GID
`1000:1000`) sebelum `docker compose up -d`. Jika path belum ada, Docker dapat
membuatnya sebagai `root:root` dan menyebabkan `PermissionError`. Untuk
production, sebaiknya tempatkan data persisten pada disk atau partisi data
terpisah, misalnya `/mnt/pacs-data/...`:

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

Setel `OHIF_VIEWER_URL` ke URL yang bisa dibuka browser PC: misalnya
`http://<STAGING_VM_IP>/ohif/viewer` di staging atau
`https://<DOMAIN_RS>/ohif/viewer` setelah HTTPS production siap. Jangan
gunakan `127.0.0.1` untuk browser PC pengguna. `FRONTEND_PORT` default `80`;
gunakan `8081` bila port 80 bentrok di development lokal, lalu tambahkan
`:8081` pada URL browser dan `OHIF_VIEWER_URL`.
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

## 2. Pintu Masuk Nginx Container

Nginx dalam container `frontend` menjadi pintu masuk HTTP pada port host `80`.
Ia menyajikan SPA pada `/`, mem-proxy `/ohif/` ke Nginx dalam container `ohif`
di `ohif:8080`, dan mem-proxy `/dicom-web/` langsung ke `orthanc:8042`.
Nginx OHIF tetap menyajikan aset statis OHIF. Rute `/pacs`, `/mwl`, `/ai`,
dan `/simulate` menuju `backend-vismed:3000`; `/api` dan `/dicom-mcp` menuju
gateway host di `host.docker.internal:4000`. Prefix DICOMweb dipertahankan.
Orthanc HTTP (`127.0.0.1:8042`), OHIF (`127.0.0.1:8080`), dan backend
(`127.0.0.1:3000`) tetap terikat loopback host; Orthanc Admin UI diakses
melalui SSH tunnel bila diperlukan. Port DICOM `4242` tetap dipublikasikan.

Akses browser PC tanpa SSH tunnel memerlukan rute jaringan ke VM dan port
`80/tcp` yang diizinkan firewall VM serta firewall jaringan. Untuk HTTPS
production nantinya, tambahkan pemetaan `443:443` pada `frontend`, mount
sertifikat TLS ke container, konfigurasi blok server `listen 443 ssl` dalam
`apps/frontend/nginx.conf`, dan tentukan apakah HTTP dialihkan ke HTTPS.
URL `https://<DOMAIN_RS>` digunakan setelah langkah tersebut selesai.

## 3. Migrasi dan Verifikasi

Pada stack yang sudah berjalan, perbarui checkout dan setel `FRONTEND_PORT=80`
serta `OHIF_VIEWER_URL` ke alamat browser PC di root `.env`. Siapkan image
frontend sebelum melepas port 80 dari Nginx host. Jalankan cutover berikut di
VM pada jendela pemeliharaan; mulai dari root repository:

```bash
docker compose build frontend
sudo systemctl disable --now nginx
docker compose up -d frontend
docker compose ps
```

`depends_on` akan menyalakan `backend-vismed`, `ohif`, dan dependensi mereka
bila belum aktif. Pastikan port 80 VM diizinkan firewall, lalu dari browser PC
tanpa SSH tunnel buka `http://<STAGING_VM_IP>/` dan
`http://<STAGING_VM_IP>/ohif/`. Periksa juga akses DICOMweb melalui aplikasi.
Jika `.env` masih menetapkan `FRONTEND_PORT=8081`, ubah menjadi `80` sebelum
cutover. Menghentikan Nginx host dan memulai frontend dapat menimbulkan jeda
singkat layanan.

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
berkas video, hasil konversi, dan DICOM. Jika Orthanc mengaktifkan Basic Auth,
uji bahwa browser OHIF dapat mengakses `/dicom-web/` dengan autentikasi yang
berlaku.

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
