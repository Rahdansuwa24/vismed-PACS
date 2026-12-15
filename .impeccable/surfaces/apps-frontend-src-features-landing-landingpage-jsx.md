---
version: 1
slug: "apps-frontend-src-features-landing-landingpage-jsx"
primary_target: "apps/frontend/src/features/landing/LandingPage.jsx"
related_targets: []
---

# Surface Brief: VisMed PACS Landing Page

- **Scope & Mode:** Route `/` (`apps/frontend/src/features/landing/LandingPage.jsx`) · Visitor mode: **Persuade**
- **Audience & Job:** Klinisi, dokter radiologi, dan administrator TI/PACS yang membuka gerbang utama **Visual Medical (VisMed)** untuk masuk ke workspace `/dashboard` serta melihat status tiga komponen (**VisMed**, **OHIF**, **Orthanc Local Network VM**).
- **Constraints:** Satu layar pertama saja tanpa seksi bawah; Full Bahasa Indonesia; pojok kiri atas hanya ikon logo VisMed tanpa teks; bagian tengah atas menampilkan identitas Visual Medical (pencitraan medis & analisis radiologi AI); palet warna mengikuti warna resmi logo VisMed (`#0E635A`, `#1EA396`, `#96E7E0`); ilustrasi 3D hero bertema radiologi & AI (bukan kapsul obat); hanya **VisMed** yang ditautkan ke `/dashboard`, sedangkan path **OHIF** dan **Orthanc** sengaja dibiarkan kosong; raster hero membawa provenance `embed-prompt`.

## Direction contract

- **THESIS:** Gerbang satu-layar Visual Medical bergaya editorial klinis-teal yang memadukan wordmark monumental `VisMed®` dengan visual 3D pemindai radiologi dan analisis AI serta tiga kartu gerbang (`VisMed`, `OHIF`, `Orthanc`).
- **OWN-WORLD:** Palet teal-aqua yang diambil langsung dari logo VisMed (`#CFEAE6` bingkai luar, `#F8FDFC` kanvas klinis, `#0B4640` / `#0E635A` teal gelap, `#1EA396` & `#96E7E0` aksen aqua); pojok kiri hanya ikon logo; identitas 2-kolom `Visual Medical / Pencitraan Medis & AI` dan `Analisis Radiologi / Ekosistem PACS Terpadu`; tipografi `Schibsted Grotesk` + `Instrument Serif` miring pada subjudul kartu.
- **STORY:** Pengunjung langsung mengenali Visual Medical sebagai platform pencitraan medis dan analisis radiologi AI, lalu masuk ke **VisMed** (`/dashboard`) sementara **OHIF** (`Belum Dipasang`) dan **Orthanc** (`Local Network VM · Belum Publik`) tampil tanpa tautan aktif.
- **FIRST VIEWPORT:** Header satu baris (ikon logo kiri, identitas Visual Medical tengah, pil `Buka VisMed →` kanan), wordmark `VisMed®` ditumpangi ilustrasi 3D pemindai radiologi & voxel AI, dok 3 kartu gerbang, dan 1 baris footer.
- **FORM:** Single-screen Visual Medical teal portal (posisi 1, pinned dari revisi warna logo & 3D radiologi AI pengguna); `seed: none (pinned) — "untuk bagian gambar 3d ini tidak cocok menurut saya kan vismed kepanjangan dari visualmedical dan project ini untuk menganalisa hasil radiologi/pencitraan medis untuk dianalisa ai, jadi buatkan yang lain lebih cocok dan logo dipojok kiri cukup gambar logo tanpa teks vismed, dan bagian tengah atas teksnya ganti tidak cocok. dan ubah warna tampilan landing page mengikuti warna logo vismed"`.
- **FINISH:** unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
