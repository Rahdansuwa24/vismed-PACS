---
name: VisMed (Visual Medical) Editorial Portal
description: Sistem desain satu-layar berbasis palet teal-aqua resmi logo VisMed untuk gerbang Visual Medical (VisMed, OHIF, Orthanc).
colors:
  teal-frame: "#cfeae6"
  teal-tint: "#e3f5f3"
  teal-canvas: "#f8fdfc"
  pure-white: "#ffffff"
  teal-aqua: "#96e7e0"
  teal-mid: "#53c4b9"
  teal-brand: "#1ea396"
  teal-deep: "#0e635a"
  teal-surface: "#0b4640"
  teal-ink: "#072e2a"
  slate-teal-secondary: "#25534e"
  slate-teal-muted: "#3d6c66"
  amber-local-bg: "#fef3c7"
  amber-local-fg: "#7a4604"
typography:
  display:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(3.9rem, 13vw, 10.8rem)"
    fontWeight: 700
    lineHeight: 0.86
    letterSpacing: "-0.055em"
  title:
    fontFamily: "Instrument Serif, Georgia, serif"
    fontSize: "1.05rem"
    fontWeight: 400
    lineHeight: 1.2
    letterSpacing: "0em"
  body:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.84rem"
    fontWeight: 400
    lineHeight: 1.48
    letterSpacing: "0em"
rounded:
  md: "18px"
  lg: "24px"
  pill: "999px"
spacing:
  sm: "0.5rem"
  md: "1rem"
  lg: "1.5rem"
  xl: "2rem"
components:
  button-primary:
    backgroundColor: "{colors.teal-surface}"
    textColor: "{colors.pure-white}"
    rounded: "{rounded.pill}"
    padding: "4px 5px 4px 16px"
  button-primary-hover:
    backgroundColor: "{colors.teal-deep}"
  card-dock-primary:
    backgroundColor: "{colors.teal-surface}"
    textColor: "{colors.teal-canvas}"
    rounded: "{rounded.md}"
    padding: "16px 22px"
  card-dock-placeholder:
    backgroundColor: "{colors.pure-white}"
    textColor: "{colors.teal-ink}"
    rounded: "{rounded.md}"
    padding: "16px 22px"
  status-badge-local:
    backgroundColor: "{colors.amber-local-bg}"
    textColor: "{colors.amber-local-fg}"
    rounded: "{rounded.pill}"
    padding: "4px 10px"
---

# Design System: VisMed (Visual Medical) Editorial Portal

## Overview

**Creative North Star: "Optical Clinical Clarity"**

Sistem desain satu-layar ini menerjemahkan identitas **Visual Medical (VisMed)**—platform analisis radiologi dan pencitraan medis berbasis AI—ke dalam kanvas klinis sejuk berwarna putih-mint (`teal-canvas`) yang dibingkai oleh pita *sea-mist teal* (`teal-frame`) dan ditahan oleh teal gelap (`teal-surface`) dari palet resmi logo VisMed.

**Key Characteristics:**
- Palet warna diturunkan langsung dari `vismed-logo.png` (`#0E635A` hingga `#96E7E0`) untuk menyatukan merek dengan antarmuka.
- Pojok kiri atas menampilkan ikon logo VisMed tunggal tanpa teks pendamping, disertai identitas ringkas *Visual Medical · Pencitraan Medis & AI*.
- Aset 3D hero bertema pemindai optik radiologi dan voxel analisis AI, menggantikan metafora kapsul farmasi.

## Colors

Seluruh permukaan, tinta, dan lencana ditarik dari spektrum teal-aqua logo VisMed untuk menjaga kejelasan kontras klinis.

### Primary
- **Teal Surface** (`teal-surface`): Latar tombol pil `Buka VisMed`, kartu utama `VisMed`, dan wordmark monumental `VisMed®`.
- **Teal Deep** (`teal-deep`): Keadaan hover tombol utama dan tinta lencana status netral.
- **Teal Brand** (`teal-brand`): Aksen fokus interaktif dan spektrum dominan logo.

### Secondary
- **Teal Frame** (`teal-frame`): Bingkai tepi luar halaman pada desktop.
- **Teal Tint** (`teal-tint`): Latar lencana netral `Belum Dipasang` dan lingkaran ikon pasif.
- **Teal Aqua** (`teal-aqua`): Teks sekunder dan subjudul di atas permukaan gelap `teal-surface`.

### Neutral
- **Teal Canvas** (`teal-canvas`): Permukaan utama kanvas putih-mint klinis.
- **Pure White** (`pure-white`): Permukaan kartu placeholder (`OHIF`, `Orthanc`) dan lencana panah tombol pil.
- **Amber Local** (`amber-local-bg` / `amber-local-fg`): Penanda status `Local Network VM · Belum Publik` pada kartu Orthanc.

### Named Rules
**The Logo-Derived Palette Rule.** Seluruh rona hijau/teal pada bingkai, tombol, kartu, dan wordmark wajib bersumber dari keluarga warna resmi logo `vismed-logo.png`.

## Typography

**Display Font:** `Schibsted Grotesk` (fallback `ui-sans-serif, system-ui, sans-serif`)
**Editorial Subtitle Font:** `Instrument Serif` (italic, fallback `Georgia, serif`)
**Body Font:** `Schibsted Grotesk`

**Character:** Wordmark geometris rapat berpadu dengan subjudul `Instrument Serif` miring menghadirkan keseimbangan editorial klinis yang modern.

### Hierarchy
- **Display** (`700`, `clamp(3.9rem, 13vw, 10.8rem)`, line-height `0.86`, tracking `-0.055em`): Wordmark hero `VisMed®`.
- **Card Title** (`700`, `1.35rem`, line-height `1.15`, tracking `-0.025em`): Judul gerbang (`VisMed`, `OHIF`, `Orthanc`).
- **Editorial Subtitle** (`400 italic`, `1.05rem`, line-height `1.2`): Subjudul peran tiap gerbang.
- **Body** (`400`, `0.84rem`, line-height `1.48`): Deskripsi ringkas pada tiap kartu.

## Layout

Kanvas `.lp-canvas` (`max-width: 1360px`) berada di tengah bingkai `teal-frame` dan mengisi satu viewport penuh pada desktop (`1440×900`): header tiga kolom, hero sentral (`VisMed®` + visual 3D radiologi AI + grid 3 kartu), dan garis footer satu baris. Pada seluler (`<=768px`), bingkai luar dilepas agar kanvas mengisi lebar penuh dan kartu menumpuk rapi dalam satu kolom.

## Elevation & Depth

Latar dasar rata (`teal-canvas` di atas `teal-frame`) dengan bayangan lembut ber-offset berwarna teal gelap hanya pada kanvas utama dan kartu `VisMed` interaktif.

### Shadow Vocabulary
- **Card Ambient** (`box-shadow: 0 18px 40px -22px rgba(7, 46, 42, 0.2)`): Bayangan dasar kanvas dan kartu utama.
- **Card Lift** (`box-shadow: 0 24px 48px -20px rgba(7, 46, 42, 0.3)`): Bayangan saat hover pada kartu `VisMed`.

## Shapes

Radius pil (`999px`) pada tombol CTA dan lencana status; radius `18px` pada kartu dok gerbang; radius `24px` pada kanvas utama desktop; serta lingkaran `50%` pada lencana ikon kanan kartu.

## Components

### Buttons (Pill CTA)
- **Shape:** Pil penuh (`999px`).
- **Primary:** Latar `teal-surface` dengan teks `pure-white`, padding `4px 5px 4px 16px`, dan lencana panah putih `30px`.
- **Hover / Focus:** Latar `teal-deep`, naik `-1px`, dan `:focus-visible` menampilkan ring `0 0 0 3px rgba(30, 163, 150, 0.36)`.

### Gateway Dock Cards
- **Primary Active (`VisMed`):** Tautan `<Link to="/dashboard">` berlatar `teal-surface` dengan teks terang, subjudul `Instrument Serif`, dan ikon panah putih.
- **Placeholder (`OHIF`, `Orthanc`):** Elemen `<div>` non-tautan berlatar `pure-white`, lencana status netral atau `amber-local`, tanpa tautan keluar.

### Navigation
- **Desktop:** Ikon logo tunggal kiri (`42×42px`), identitas dua kolom di tengah (`Visual Medical / Pencitraan Medis & AI` dan `Analisis Radiologi / Ekosistem PACS Terpadu`), serta tombol `Buka VisMed →` di kanan.
- **Mobile (`<=768px`):** Blok teks tengah disembunyikan agar bilah atas tetap satu baris bersih.

## Do's and Don'ts

### Do:
- **Do** tampilkan hanya ikon logo VisMed di pojok kiri atas header landing page tanpa teks tambahan.
- **Do** gunakan ilustrasi 3D bertema radiologi dan analisis AI yang menyatu via `mix-blend-mode: multiply`.

### Don't:
- **Don't** gunakan simbol farmasi (pil/kapsul obat) untuk merepresentasikan Visual Medical.
- **Don't** tambahkan tautan aktif untuk OHIF dan Orthanc sebelum jalur integrasinya resmi ditentukan.
- **Don't** gunakan kode warna hex mentah di luar `landing-tokens.css`.
