# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Klinisi, dokter radiologi, staf poliklinik, serta administrator TI & PACS yang menggunakan **Visual Medical (VisMed)** untuk menganalisis hasil radiologi dan pencitraan medis berbasis AI.

## Product Purpose

Menyediakan satu halaman gerbang utama ringkas (single-screen landing page) di `/` bagi ekosistem **Visual Medical (VisMed)** yang mengarahkan ke workspace utama serta memetakan komponen PACS:
1. **VisMed** (`/dashboard`) — terintegrasi langsung menuju platform klinis Visual Medical (simulasi MWL, konversi video ke DICOM, VisMed AI untuk analisis radiologi, portal pasien, worklist radiologi, monitor ECG Forwarder).
2. **OHIF** — penampil DICOM web yang saat ini jalur/tautannya sengaja dibiarkan kosong (`belum dipasang` pada landing page).
3. **Orthanc** — server arsip PACS DICOM di jaringan lokal VM (`Local Network VM · belum dipublikasikan`) yang jalur/integrasinya sengaja dibiarkan kosong pada landing page.

## Positioning

Satu halaman gerbang satu-layar yang selaras dengan identitas **Visual Medical**: menampilkan visual 3D pemindai radiologi & node analisis AI dengan palet warna resmi logo VisMed (`#0E635A` – `#1EA396` – `#96E7E0`), menghubungkan pengguna ke `/dashboard`, dan menjaga OHIF serta Orthanc tetap bersih tanpa integrasi palsu.

## Operating Context

- Halaman utama berada pada route `/` di `apps/frontend`, sementara dashboard aplikasi klinis berada di `/dashboard` dan seluruh route internal lainnya tetap dipertahankan.
- Landing page bersifat statis tanpa panggilan API kesehatan backend ataupun integrasi path/proxy OHIF dan Orthanc.
- Bahasa antarmuka untuk landing page adalah Bahasa Indonesia dengan istilah teknis baku (`Visual Medical`, `VisMed`, `OHIF`, `Orthanc`, `DICOM`, `Local Network VM`).

## Capabilities and Constraints

- **VisMed**: navigasi SPA langsung menuju `/dashboard`.
- **OHIF**: path kosong (non-navigasi, status `Belum Dipasang`).
- **Orthanc**: path kosong (non-navigasi, status `Local Network VM · Belum Publik`).
- **Tata letak ringkas**: hanya menampilkan bagian pertama (header dengan logo tanpa teks di pojok kiri, identitas Visual Medical di tengah atas, tombol `Buka VisMed →`, wordmark hero dengan ilustrasi 3D radiologi & AI, dok tiga gerbang, dan garis kaki satu baris).

## Brand Commitments

- Mempertahankan aset logo resmi VisMed (`apps/frontend/public/vismed-logo.png` / `apps/frontend/src/assets/vismed-logo.png`) tampil sebagai ikon tunggal di pojok kiri atas tanpa teks pendamping.
- Mengadopsi warna palet logo VisMed (`#0B4640`, `#0E635A`, `#1EA396`, `#53C4B9`, `#96E7E0`, bingkai `#CFEAE6`, kanvas `#F8FDFC`).
- Mengikuti struktur editorial satu-layar dengan ilustrasi 3D bertema radiologi dan analisis AI (`hero-vismed-imaging.png`).

## Evidence on Hand

- `apps/frontend/src/app/App.jsx` dan `apps/frontend/src/features/dashboard/DashboardPage.jsx` untuk rute `/dashboard`.
- `apps/frontend/public/vismed-logo.png` sebagai sumber palet warna dan logo resmi VisMed.
- `apps/frontend/src/assets/landing/hero-vismed-imaging.png` sebagai aset visual hero utama radiologi & AI.

## Product Principles

1. **Identitas Visual Medical**: Seluruh warna dan ilustrasi mencerminkan bidang pencitraan medis radiologi dan analisis AI.
2. **Fokus Satu Layar**: Seluruh gerbang utama tampil utuh dalam satu layar pertama tanpa seksi pengisi di bawahnya.
3. **Kejujuran Integrasi**: Hanya VisMed (`/dashboard`) yang aktif ditautkan; OHIF dan Orthanc dibiarkan kosong sampai integrasi siap dipasang.

## Accessibility & Inclusion

- Menjamin keterbacaan dengan rasio kontras teks minimal 4.5:1, menyediakan tautan lewati (skip-link) langsung ke konten utama, menampilkan indikator focus ring keyboard yang tampak jelas, serta mematuhi preferensi sistem `prefers-reduced-motion`.
