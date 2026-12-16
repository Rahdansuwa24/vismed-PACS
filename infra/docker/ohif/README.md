# Akun VisMed dan build OHIF

## Akun dan akses

Backend menjalankan migrasi akun saat startup di `vismed_app`. Akun baru
memerlukan password 12–128 karakter. Sesi login berlaku hingga delapan jam.
Token citra berlaku hingga lima menit, terikat pada sesi aktif dan satu UID
studi yang dipilih. Membuka studi lain mengganti scope viewer untuk browser
tersebut. Mengakhiri sesi juga mencabut akses citra.

Dari Bash di host Compose, buat ADMIN pertama. Input password disembunyikan
dan diteruskan melalui stdin.

```bash
read -rsp 'Password ADMIN: ' vismed_admin_input
printf '\n'
printf '%s\n' "$vismed_admin_input" | docker compose exec -T backend-vismed node bin/provision-admin admin
unset vismed_admin_input
```

ADMIN masuk di `/login`, membuat akun pegawai, dan memverifikasi identitas serta
nomor rekam medis sebelum aktivasi. Isi issuer sesuai DICOM ketika digunakan.
Registrasi pasien di `/patient-viewer` menghasilkan permintaan tertunda.
Pasien menunjukkan kode pendaftaran kepada ADMIN saat verifikasi identitas.
Kode ini mengaitkan proses verifikasi dengan akun yang dibuat pasien.
Pasien yang kehilangan kode dapat meminta kode baru dengan mendaftar ulang
menggunakan nomor RM dan password yang sama selama akun masih tertunda.

| Role | DICOMweb | Portal dan operasional |
| --- | --- | --- |
| ADMIN | Ditolak | Kelola akun dan aktivasi |
| RADIOGRAPHER | Baca dan operasi tulis pada resource yang diizinkan proxy | Worklist, simulator, dan upload |
| DOCTOR | GET dan HEAD | Akses baca klinis |
| PATIENT | GET dan HEAD terikat studi pada `/pacs/patient-dicomweb` | Studi akun aktif dan ringkasan SR |

Gunakan HTTPS dan tetapkan `VISMED_PUBLIC_ORIGIN` sesuai origin di browser.
Untuk sandbox HTTP lokal, gunakan `VISMED_SECURE_COOKIES=false` dan origin
lokal yang sesuai. Pertahankan port Orthanc, gateway dan backend pada loopback
host sebagaimana Compose. Endpoint internal menggunakan token layanan
terpisah dari signing key viewer.

## Pasang build yang telah diuji

Compose memasang build staf di `OHIF_BUILD_DIR` dan build pasien di
`OHIF_PATIENT_BUILD_DIR`. Konfigurasi staf memilih datasource `/dicom-web`
dan menampilkan kontrol upload sesuai sesi. Konfigurasi pasien menggunakan
`/pacs/patient-dicomweb`, menonaktifkan upload dan daftar studi, dan
memerlukan mode `@ohif/mode-vismed-readonly`. Biarkan
`VISMED_PATIENT_OHIF_ENABLED=false` sampai build pasien lulus verifikasi.
Portal dan panel ringkasan SR dapat diuji sebelum viewer diaktifkan.

Pada checkout `OHIF/Viewers` yang versinya disetujui:

1. Catat commit OHIF, versi Cornerstone, dan lockfile. Daftarkan dua mode
   mengikuti mekanisme plugin versi build. Mode `vismed-radiographer`
   menyediakan toolbar klinis dan jalur ekspor melalui STOW-RS. Mode
   `vismed-readonly` memakai viewport citra dan SR serta menghilangkan
   upload, reject, save dan export yang menulis ke server.
2. Jadikan `@ohif/extension-cornerstone-dicom-sr` dependensi mode yang
   membutuhkan SR. Pasang SOP Class handler dan viewport untuk
   Comprehensive SR serta Comprehensive 3D SR. Kaitkan auto-hydrate ke
   API extension yang ada pada commit itu dan uji setelah metadata citra
   terpasang. Hydrate read-only harus mengubah state viewport lokal saja.
3. Jika `ReferenceError: __filename is not defined` terjadi, reproduksi
   pada build yang terkunci, identifikasi entry browser yang dimuat dari
   `@cornerstonejs/ai` melalui stack/sourcemap, dan gunakan entry browser
   atau versi dependency yang kompatibel. Uji ulang worker dan refresh
   rute yang memuat SR. Patch final bergantung pada file sumber dan versi
   paket yang memicu error.
4. Bangun aset dengan base path `/ohif/` untuk staf dan `/ohif-patient/`
   untuk pasien. Pastikan `index.html`, app-config, JS chunks dan worker
   memakai base path yang sesuai. Route pasien yang dipakai portal
   adalah `/ohif-patient/viewer`. Uji direct load, refresh, citra, frame,
   bulkdata, dan SR dengan dua pasien sintetis sebelum mengaktifkan build.
   Aktifkan mode staf kustom di app-config setelah mode tersebut tersedia.

Backend adalah batas akses. Ringkasan portal hanya menampilkan isi
Comprehensive/Comprehensive 3D SR TID 1500 yang ditandai `COMPLETE` dan
`VERIFIED`. Proxy DICOMweb memberikan objek dari studi yang disetujui, sehingga
kebijakan pelepasan laporan klinis dan publikasi SR mentah perlu ditetapkan
sebelum viewer pasien diaktifkan untuk data operasional.
