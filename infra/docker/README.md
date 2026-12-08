# Production 3-Container Setup (`orthanc` + `ohif` + `ecg-forwarder`)

## 1. Persiapan Folder & Environment di VM (`~/servers`)

Buat direktori volume terlebih dahulu dengan user non-root (`pacs`, UID/GID `1000:1000`) sebelum menyalakan container agar tidak terjadi `PermissionError`:

```bash
mkdir -p /home/pacs/pacs-data/orthanc-db /home/pacs/pacs-data/ftp_incoming
cd ~/servers
cp .env.docker.example .env
cp apps/forwarder/.env.example apps/forwarder/.env
```

Lalu isi:
- `~/servers/.env`: `ORTHANC_USERNAME`, `ORTHANC_PASSWORD`, `OHIF_BUILD_DIR=/var/www/html/ohif`, `ORTHANC_DB_DIR=/home/pacs/pacs-data/orthanc-db`, `FTP_INCOMING_DIR=/home/pacs/pacs-data/ftp_incoming`
- `~/servers/apps/forwarder/.env`:
  - `FTP_PORT=2121` (dipetakan ke port host `21:2121`)
  - `FTP_ROOT=/data/edan_incoming`
  - `FTP_PASSIVE_PORTS=60000-60010`
  - `FTP_MASQUERADE_ADDRESS=<IP_VM>`
  - `ORTHANC_URL=http://orthanc:8042`
  - `BACKEND_URL=` (kosongkan jika `backend-vismed` tidak ikut dijalankan)

## 2. Konfigurasi Nginx Host (`/etc/nginx/sites-available/default`)

Pastikan Nginx host meneruskan `/ohif` ke container OHIF (`127.0.0.1:8080`) dan `/dicom-web` ke container Orthanc (`127.0.0.1:8042`):

```nginx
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

## 3. Menjalankan Stack Production

Pastikan Orthanc manual (port `8042`) dimatikan terlebih dahulu jika berjalan di VM yang sama, lalu jalankan:

```bash
docker compose up -d --build
docker compose ps
```
