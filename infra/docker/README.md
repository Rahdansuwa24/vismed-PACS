# VisMed PACS dengan Docker Compose

Compose menjalankan 8 container, yaitu `postgres-pacs`, `orthanc`, `ohif`, `ecg-forwarder`,
`backend-vismed`, `frontend`, `dicom-gateway` dan `ai-vision-service`.
Gateway menjalankan MCP lewat stdio secara offline. Build memerlukan akses
ke GitHub, registry image dan repositori paket.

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
jaringan Compose. Frontend dan backend memanggil `dicom-gateway:4000`.
Gateway menghubungi `backend-vismed:3000` untuk callback dan
`ai-vision-service:5000` untuk Vision. Override `VISION_SERVICE_URL` atau
`OLLAMA_HOST` hanya bila memakai server lain. Healthcheck berjalan mandiri.

Siapkan `VISION_MODEL_DIR` (default `./models`) berisi `<domain>/model.onnx`
dan berkas pendamping yang dapat dibaca UID 1000. Mount `/app/models`
bersifat read-only. Gateway menulis ke `WORKLIST_DIR` sebagai UID 1000,
Orthanc membacanya read-only. Port 4000 dan 5000 terikat loopback host.

Pada staging 3,8 GiB gunakan `VISION_MAX_LOADED_MODELS=2` dan
`VISION_PRELOAD_MODELS=false`. `configured` menunjukkan berkas tersedia,
`loaded` menunjukkan sesi dalam cache. Setelah mengganti model, panggil
`curl -fsS -X POST http://127.0.0.1:5000/reload-models`. Preload `true`
memuat sesuai batas. Pada VM besar gunakan 9 atau 0 (tanpa batas).
Request yang masih berjalan memegang sesi sampai selesai sehingga pemakaian
RAM sementara bisa melampaui kapasitas cache.

## 2. Pintu Masuk Nginx Container

Nginx dalam container `frontend` menjadi pintu masuk HTTP pada port host `80`.
Ia menyajikan SPA pada `/`, mem-proxy aset `/ohif/` dan `/ohif-patient/` ke
container `ohif`, dan mengirim DICOMweb ke backend untuk otorisasi sesi.
Nginx OHIF tetap menyajikan aset statis OHIF. Rute `/pacs`, `/mwl`, `/ai`,
dan `/simulate` menuju `backend-vismed:3000`; `/api` dan `/dicom-mcp` tetap internal di
`dicom-gateway:4000`. Prefix DICOMweb dipertahankan.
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
sebelum menghentikan proses lama. Jalankan cutover berikut di
VM pada jendela pemeliharaan; mulai dari root repository:

```bash
docker compose build
# Jalankan hanya untuk unit host lama yang terpasang.
sudo systemctl disable --now dicom-gateway.service
sudo systemctl disable --now onnx-vision.service
sudo systemctl disable --now nginx
# Untuk supervisor lain, hentikan proses dan matikan autostart di sana.
ss -ltn '( sport = :4000 or sport = :5000 or sport = :80 )'
# Setelah port bebas pada migrasi awal, mulai seluruh stack.
docker compose up -d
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
`/api/decode-dicom/health` (gateway), `http://127.0.0.1:5000/health`, dan upload
multipart. Nginx mengizinkan total request 512 MiB, termasuk overhead
multipart untuk batas berkas video 500 MiB. Log ECG tersimpan di volume
`backend-ecg-logs`. Upload video dan chat memakai ruang sementara di
container backend. Gateway membutuhkan ruang sementara di container untuk
berkas video, hasil konversi, dan DICOM. Jika Orthanc mengaktifkan Basic Auth,
uji bahwa browser OHIF dapat mengakses `/dicom-web/` dengan autentikasi yang
berlaku.

Untuk memvalidasi Compose tanpa membuka konfigurasi aktif, gunakan
`docker compose --env-file <file-sintetis> config --no-env-resolution --quiet`
dengan nilai uji nonrahasia untuk `ORTHANC_USERNAME`, `ORTHANC_PASSWORD`,
`POSTGRES_ADMIN_PASSWORD`, `ORTHANC_DB_PASSWORD`, dan `VISMED_APP_DB_PASSWORD`.
Sertakan `VISMED_STUDY_HOOK_TOKEN` jika penyelesaian otomatis diaktifkan.
Sertakan nilai sintetis terpisah untuk `VISMED_VIEWER_SECRET`,
`VISMED_INTERNAL_TOKEN`, dan `VISMED_SR_SERVICE_TOKEN`.
Opsi `--no-env-resolution` mencegah pembacaan env file service ECG saat
validasi.

## 4. Registrasi Modality DICOM (`orthanc.json`)

`infra/docker/orthanc/orthanc.json` sudah mengaktifkan `Worklists` (MWL `C-FIND`),
`DicomAet: "VISMED_ORTHANC"`, dan `DicomModalitiesInDatabase: true`.

Dengan registry database, Orthanc mengabaikan daftar statis `DicomModalities`.
Saat startup, `mcp.lua` mengatur entri khusus `MCPSCU` lewat REST internal.
Entri ini mengizinkan C-ECHO, C-FIND dan C-GET. Gunakan REST `/modalities`
untuk alat lain. Jika mengubah `DICOM_MCP_CALLING_AET`, sesuaikan AET di
skrip dan mulai ulang Orthanc. Batasi akses port 4242 di firewall ke jaringan
alat tepercaya karena AET saja tidak membuktikan asal koneksi.
[Referensi konfigurasi Orthanc](https://orthanc.uclouvain.be/hg/orthanc/file/default/OrthancServer/Resources/Configuration.json)

- **Untuk penguncian Production** setelah seluruh alat terdaftar, ubah
  `"DicomCheckCalledAet": true`, `"DicomAlwaysAllowStore": false`, dan
  `"DicomAlwaysAllowFindWorklist": false`, lalu `docker compose restart orthanc`.
  Cocokkan hostname/IP registry dengan alamat sumber yang terlihat pada Orthanc.
  Aktifkan `DicomCheckModalityHost` setelah kesesuaian alamat dan NAT terverifikasi.
  Dari jaringan uji, periksa C-ECHO, MWL C-FIND dan C-STORE untuk AET terdaftar.
  Uji penolakan MWL C-FIND/C-STORE untuk AET asing dan asosiasi dengan called AET
  yang salah. Izin C-ECHO untuk AET asing dikendalikan terpisah oleh
  `DicomAlwaysAllowEcho`.

## 5. Verifikasi sintetis di VM Linux

Dari root repo, jalankan `bash infra/docker/verify-synthetic.sh` sebagai UID
1000 dengan Docker Compose v2 yang mendukung `--no-env-resolution` dan
`--wait`, Python 3, serta OpenSSL. Skrip memvalidasi delapan layanan, lalu
menjalankan PostgreSQL, Orthanc, backend, gateway, dan Vision di proyek
sementara tanpa port host. Ia memeriksa tool, health, MWL, video sintetis,
query MCP dan penyelesaian order setelah event `STABLE_STUDY`.
Direktori sementara berisi data sintetis dapat
dihapus setelah pengujian. Gunakan VM uji dengan akses build ke internet.

## 6. PostgreSQL dan migrasi dari Tahap 1

### Instalasi baru

Isi `POSTGRES_DATA_DIR` dengan direktori persisten khusus PostgreSQL 16.
Gunakan nilai berbeda untuk admin, role Orthanc, role backend, dan token webhook.
Pada volume kosong, script init membuat `vismed_orthanc` dengan role
`orthanc_user` dan `vismed_app` dengan role `vismed_app_user`. Port 5432 hanya
tersedia di jaringan Compose. Orthanc memakai database pertama untuk indeks
dan `ORTHANC_DB_DIR` untuk berkas. Backend menerapkan migrasi dan memakai
database kedua untuk order, mapping, audit, observasi, pengguna, dan event.
Perubahan variabel password pada volume yang sudah diinisialisasi memerlukan
rotasi password role di PostgreSQL dan restart klien dengan nilai baru.
Jika bootstrap berhenti di tengah, periksa role dan database yang telah terbentuk
sebelum melanjutkan provisioning. Script init hanya berjalan pada direktori kosong.

### Cutover dari SQLite dan store JSON

1. Latih prosedur dengan studi dan order sintetis di proyek Compose terpisah.
   Inventarisasikan StudyInstanceUID, jumlah studi/seri/instance, entri modalitas,
   serta metadata dan label Orthanc yang dipakai instalasi. Jadwalkan jeda ingest
   dan perubahan worklist untuk cutover yang disetujui.
2. Saat layanan lama berhenti, buat backup konfigurasi, indeks SQLite dan berkas
   DICOM di `ORTHANC_DB_DIR`, volume `backend-mwl-store`, serta direktori `.wl`.
   Siapkan direktori storage Orthanc dan volume PostgreSQL baru untuk target.
3. Salin studi dengan mekanisme replikasi Orthanc yang telah diuji pada salinan
   sintetis. Jalur ekspor/impor DICOM merekonstruksi indeks dari berkas. Pulihkan
   metadata aplikasi Orthanc, label, dan registry modalitas secara terpisah
   sesuai kebutuhan. Cocokkan UID dan jumlah resource, lalu buka sampel studi
   via DICOMweb sebelum membuka kembali jalur ingest.
   [Panduan replikasi Orthanc](https://orthanc.uclouvain.be/book/users/replication.html)
4. Pasang volume `backend-mwl-store` lama sebelum backend PostgreSQL pertama
   dijalankan. Startup mengimpor `/app/tmp/mwl/worklist.json` di transaksi yang
   sama dengan pencatatan migrasinya. Bandingkan order, mapping, audit, observasi,
   serta pekerjaan pending dengan backup. Jika backend sudah diinisialisasi
   tanpa volume lama, lakukan rehearsal ulang pada database target kosong atau
   pulihkan dari backup yang sesuai sebelum cutover.
5. Jika pemeriksaan gagal sebelum ingest dibuka, hentikan stack target dan
   gunakan kembali konfigurasi, storage SQLite, volume JSON, serta worklist
   lama. Jika target sudah menerima perubahan, rekonsiliasi studi dan order yang
   masuk setelah cutover sebelum kembali ke stack lama. Backup PostgreSQL target
   dan berkas DICOM dengan titik pemulihan yang konsisten.
   [Panduan backup Orthanc](https://orthanc.uclouvain.be/book/users/backup.html)

### Penyelesaian otomatis

`VISMED_AUTO_COMPLETE=false` adalah default. Isi token webhook yang unik dan aktifkan setelah modalitas sintetis
terbukti meneruskan UID worklist ke studi dan setelah menguji jeda transfer.
`StableAge: 15` adalah waktu idle Orthanc. Studi tambahan masih dapat masuk
setelah event. Untuk alur yang memerlukan konfirmasi operator, gunakan aksi
Completed di Worklist Manager.

Hook memindahkan pembacaan metadata dan HTTP ke worker. Worker menyimpan ID studi
di spool `.vismed-study-events.sqlite` pada volume storage Orthanc hingga backend
mengonfirmasi penerimaan. Event yang belum dipindahkan dari antrean memori ke spool
dapat hilang jika proses berhenti mendadak. Tinjau log Orthanc dan rekonsiliasi
secara manual jika antrean penuh atau pengiriman terputus sebelum disimpan.
Backend menerima ID Orthanc, UID studi, dan accession opsional melalui
`POST /pacs/internal/study-stable` dengan header `X-Vismed-Study-Token`, menjawab
`202` setelah insert durabel, dan menjadwalkan ulang kegagalan gateway. Hanya order
terjadwal dengan UID cocok dan accession konsisten yang dapat ditutup otomatis.
Proxy browser memblokir webhook serta rute gateway untuk hapus file dan housekeeping.
