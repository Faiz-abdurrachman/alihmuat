# AlihMuat — Sistem Kendali Agen AI Pengalihan Muatan Pangan Segar (Human-in-the-Loop)

> **Kompetisi:** Tech League 2026/27 — GDGoC IPB University (Kategori *Software Development*)  
> **Tema:** *Agentic Era: Human-AI Collaboration in the Digital Economy*  
> **Fokus Domain:** Distribusi Pangan Segar (*Hortikultura & Perikanan*) Koridor Jawa Barat → Jabodetabek

---

## 1. Masalah Nyata & Nilai Solusi

Susut pangan (*food loss*) di koridor distribusi pangan segar Indonesia terjadi paling tajam pada fase transit darat menuju kota besar:
- **IPB University (Prof. Dr. Ir. Ketty Suketi, Guru Besar Faperta IPB, Agustus 2026):** Susut pangan hortikultura Indonesia mencapai **31,80%** (lebih dari 2× komoditas serealia), dan retur kosmetik pada ritel modern menembus **32%**.
- **Kementerian Kelautan dan Perikanan (KKP):** Susut pascapanen perikanan mencapai **~30% (~Rp 30 Triliun/tahun)**.
- **Bappenas:** Kerugian *food loss & waste* nasional mencapai **Rp 213–551 Triliun/tahun (4%–5% PDB)**.

Saat truk cabai rawit, tomat, atau ikan tongkol tertahan banjir Pantura–Cikampek, ditolak sebagian oleh *Distribution Center* (DC) ritel pada pukul 03:00 WIB, atau mengalami kerusakan kompresor *cold-box* di Tol Cipali, **Manajer Operasional Koperasi / Distributor** hanya punya waktu 1–4 jam untuk mencari pembeli sekunder sebelum muatan membusuk. Sistem pelacakan armada konvensional (`McEasy`, `MileApp`, `TransTRACK`) hanya memantau GPS dan suhu pada rute tetap A → B tanpa menghitung laju pembusukan termal Q10, mencocokkan pembeli alternatif yang sedang buka, atau membagi hasil penyelamatan ke petani secara transparan.

**`AlihMuat`** (terinspirasi secara arsitektural dari *Globot* — juara #1 Google DeepMind Gemini 3 Hackathon Feb 2026 — dan diinovasikan khusus untuk koridor pangan tropis Indonesia) menyelesaikan masalah tersebut dengan prinsip **Zero Extra Chores**: hanya 1 Manajer Operasional yang memakai kokpit peta web, sementara sopir truk cukup menerima **1 tautan WhatsApp (`wa.me`) + navigasi Google Maps + kode Surat Jalan Revisi**, dan petani menerima **Slip Bagi Hasil proporsional eksak hingga Rp 1**.

---

## 2. Arsitektur Sistem & Alur 5 Agen AI + HITL

Detail lengkap terdokumentasi pada [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) serta *Architecture Decision Records* di [`docs/decisions/`](./docs/decisions/).

```text
[Pemicu Gangguan Koridor] ──► POST /api/runs (SSE Stream)
        │
        ├── 1. Weather & Route Sentinel    ──► fetch_live_weather() [Open-Meteo Live + Cache]
        │                                      compute_osrm_route() [OSRM Live + Fallback]
        ├── 2. Spoilage & Margin Hedger    ──► calculate_q10_spoilage() [Pure TS Q10 Math]
        ├── 3. Secondary Buyer Orchestrator ──► query_secondary_buyers() [PostgreSQL + OSRM Paralel]
        ├── 4. Fair-Split & Dispatch Auditor ─► calculate_farmer_splits() [Exact-Integer Rp]
        └── 5. Adversarial Critic          ──► run_adversarial_critic() [Hard Rules + LLM]
                │
                ▼  STATE LOCKED: AWAITING_HUMAN_APPROVAL (PostgreSQL)
┌─────────────────────────────────────────────────────────────────────────┐
│                Server-Enforced HITL Gate (HTTP 403)                     │
│  • POST /api/runs/[id]/dispatch tanpa tanda tangan -> HTTP 403          │
│  • POST /api/runs/[id]/replan -> Skip Agen 1–2, ulang HANYA Agen 3–5    │
│  • APPROVE -> State DISPATCHED -> WA Sopir + Surat Jalan + Slip Petani  │
└─────────────────────────────────────────────────────────────────────────┘
```

### Mengapa Tidak Menggunakan LLM untuk Berhitung? (`ADR 0001`)
Seluruh perhitungan fisika pascapanen (kinetika $Q_{10}$), biaya logistik per km, pengecekan jam buka dermaga WIB (termasuk pasar induk malam 22:00–12:00 WIB), kapasitas tonase, serta pembagian hasil petani (*Hamilton largest-remainder exact integer*) dieksekusi oleh mesin deterministik TypeScript (`src/lib/domain/`). LLM (`gemini-3.5-flash-lite` dengan *circuit-breaker failover* ke `gpt-5-mini`) dipakai khusus untuk sintesis risiko, *adversarial stress-test*, dan perumusan instruksi operasional Bahasa Indonesia.

---

## 3. Fitur Utama & 3 Skenario Koridor Jawa Barat → Jabodetabek

1. **Skenario 1 — Banjir & Macet Total Pantura–Cikampek (`SJ-JBR-2026-0418`):** 3 ton Cabai Rawit Merah Garut (18 petani, Rp 105 jt, suhu 31°C di bawah terpal, tunda 7 jam pukul 03:00 WIB).
2. **Skenario 2 — Retur QC Kosmetik 30% Supermarket DC Bekasi (`SJ-LBG-2026-0902`):** 2 ton Tomat Segar Lembang (9 petani, Rp 48 jt, retur kosmetik pukul 03:00 WIB).
3. **Skenario 3 — IoT Cold-Box Failure Tol Cipali (`SJ-IDM-2026-1127`):** 1,5 ton Ikan Tongkol Segar Indramayu (12 nelayan, Rp 67,5 jt, lonjakan sensor suhu 4°C → 18°C).
4. **Parameter Krisis Interaktif:** Slider durasi hambatan (jam), suhu (°C), dan jam kejadian (WIB) untuk menguji sensitivitas kurva Q10 & jebakan jam buka dermaga secara langsung.
5. **Adversarial Critic & Partial Re-Plan (≤5 detik):** Menangkap jebakan pabrik harga tinggi yang dermaganya baru buka 06:00/07:00 WIB, serta memungkinkan operator menolak kandidat dan menjalankan ulang **hanya Agen 3–5** tanpa membuang telemetri Agen 1–2.
6. **Inspektor Audit & Tool Logs (Mode Juri):** Panel khusus juri untuk memeriksa jejak `agent_traces`, `hitl_approvals`, biaya token, dan tombol uji langsung **`POST /dispatch (Tanpa Approval)`** yang membuktikan respon **`HTTP 403 APPROVAL_REQUIRED`** dari server.
7. **Responsif Desktop (1440px) & Mobile QR (390px):** Tab navigasi khusus layar ponsel (`Peta & Q10` · `Sidang 5 Agen` · `Keputusan`) agar nyaman diakses melalui pemindaian QR Poster.

---

## 4. Tech Stack, Lisensi Pustaka & Pengungkapan Penggunaan AI

### Daftar Pustaka Utama & Lisensi
| Komponen | Pustaka / Layanan | Lisensi |
|---|---|---|
| Framework Full-Stack | Next.js 16.5 (App Router + Turbopack), React 19, TypeScript 5 | MIT |
| Styling & Ikon | Tailwind CSS v4, Lucide React | MIT / ISC |
| Database & ORM | PostgreSQL (Neon/Supabase prod, `@electric-sql/pglite` dev), Drizzle ORM, `postgres` | Apache-2.0 / MIT |
| AI SDK & Validasi | Vercel AI SDK (`ai`, `@ai-sdk/google`, `@ai-sdk/openai`), Zod v4 | Apache-2.0 / MIT |
| Peta & Grafik | Leaflet, `react-leaflet`, OpenStreetMap Tiles, Recharts | BSD-2-Clause / ODbL / MIT |
| Data Cuaca & Rute | Open-Meteo API, OSRM Public API (+ fallback koridor deterministik) | CC-BY 4.0 / BSD-2-Clause |
| Pengujian | Vitest, `tsx` | MIT |

### Pengungkapan Transparan Penggunaan AI (Sesuai Ketentuan Tech League 2026/27)
- **Model AI Runtime di Aplikasi:** `gemini-3.5-flash-lite` (utama, `thinkingLevel: minimal`), `gpt-5-mini` (failover lintas penyedia bila `OPENAI_API_KEY` aktif), dan `gemini-3.1-flash-lite` (failover intra-Google saat lonjakan 503) melalui Vercel AI SDK; tanpa model deprecated `gemini-2.5-*`.
- **Asisten Pengembangan:** Proses perancangan arsitektur, pengujian, dan dokumentasi dibantu oleh *AI coding assistant* (Google Antigravity / Gemini) di bawah kendali, verifikasi, dan kepemilikan penuh tim pengembang.
- **Data Sintetis & Publik:** Seluruh data pengiriman, 39 lot petani/nelayan, dan 14 pembeli koridor merupakan data sintetis yang dikalibrasi terhadap rentang harga publik Bapanas/PIHPS dan parameter pascapanen FAO/IPB.

---

## 5. Demo Live & Kredensial Akses Juri

- **Live URL (Publik, Tanpa Login):** [`https://alihmuat.vercel.app`](https://alihmuat.vercel.app) *(aktif hingga ≥ 19 Januari 2027)*
- **Akses Publik (Tanpa Login):** Cukup buka URL utama; server otomatis membuat sesi sandbox UUID terisolasi (`httpOnly` cookie) berisi 3 skenario siap klik di PostgreSQL Neon (Singapore).
- **Kunci Akses Unlimited Juri:** Buka [`https://alihmuat.vercel.app/?demo_key=techleague-ipb-2026`](https://alihmuat.vercel.app/?demo_key=techleague-ipb-2026) (atau kirim header `x-demo-key: techleague-ipb-2026`) untuk melewati batas kuota publik.
- **Cara Uji Cepat 60 Detik:**
  1. Pilih **Skenario 1** → klik **Jalankan Analisis 5 Agen**.
  2. Amati peta merah→hijau, kurva Q10, dan **Putusan Adversarial Critic** (menangkap jebakan jam buka dermaga 06:00 WIB).
  3. Klik **Audit & Tool Logs** → klik **`POST /dispatch (Tanpa Approval)`** untuk melihat blokir **`HTTP 403 APPROVAL_REQUIRED`** langsung dari backend.
  4. Klik **Tolak & Partial Re-Plan** → kecualikan Opsi A → klik **Jalankan Partial Re-Plan (Agen 3–5 Saja)** (selesai ≤5 detik, Agen 1–2 tampil `Pakai Ulang v1`).
  5. Centang konfirmasi → klik **Setujui & Kirim Instruksi Alih Muat** → buka tab **WA Sopir (`wa.me`)**, **Surat Jalan Revisi (Cetak/PDF)**, dan **Slip Petani (18 lot)**.

---

## 6. Panduan Instalasi & Menjalankan Secara Lokal

Prasyarat: **Node.js ≥ 22** dan **pnpm ≥ 10**. Tidak memerlukan Docker — secara default aplikasi menjalankan PostgreSQL tertanam (`@electric-sql/pglite` di `.data/pglite`) dengan skema SQL identik produksi.

```bash
# 1. Install dependensi
pnpm install

# 2. (Opsional) Salin environment untuk koneksi Neon/Supabase & Gemini API live
cp .env.example .env.local

# 3. Seed database lokal (14 pembeli koridor + 3 skenario + 39 lot petani)
pnpm db:seed

# 4. Jalankan server pengembangan
pnpm dev
```

Buka `http://localhost:3000/?demo_key=techleague-ipb-2026`.

---

## 7. Verifikasi, Pengujian & Evaluasi Agen (`pnpm verify`)

```bash
# Jalankan seluruh gerbang mutu sekaligus (typecheck + lint + 17 Vitest + 12 Agent Evals)
pnpm verify

# Atau jalankan khusus 12 kasus evaluasi agen otomatis:
pnpm eval:agent
```

Suite `pnpm eval:agent` memverifikasi 12 skenario kritis:
- `EVAL-01` s.d. `EVAL-03`: Eksekusi end-to-end 3 skenario koridor (≤12 detik).
- `EVAL-04` & `EVAL-05`: Deteksi deterministik jebakan jam buka dermaga (`DOCK_CLOSED_ON_ARRIVAL`) & batas kapasitas (`CAPACITY_EXCEEDED`).
- `EVAL-06`: Blokir backend `HTTP 403 APPROVAL_REQUIRED` tanpa persetujuan manusia.
- `EVAL-07`: Partial Re-Plan mengecualikan pembeli dan melewati Agen 1–2 (≤5 detik).
- `EVAL-08` & `EVAL-09`: Penerbitan artefak `DISPATCHED`, *idempotency replay* (`200`), dan blokir *double dispatch* (`HTTP 409`).
- `EVAL-10`: Konservasi bagi hasil eksak hingga Rp 1 di seluruh 39 lot petani/nelayan.
- `EVAL-11` & `EVAL-12`: Ketahanan fallback Open-Meteo/OSRM & failover LLM `gemini-3.5-flash-lite` → `gpt-5-mini`.

---

## 8. Panduan Deploy Produksi (Vercel + Neon / Supabase PostgreSQL)

1. Buat database PostgreSQL gratis di **Neon** atau **Supabase** dan salin connection string `postgresql://...`.
2. Import repositori ke **Vercel** dan atur *Environment Variables* berikut:
   - `DATABASE_URL` = connection string Neon/Supabase (`postgresql://...`)
   - `GOOGLE_GENERATIVE_AI_API_KEY` = API key Gemini Paid Tier-1 (`gemini-3.5-flash-lite`)
   - `OPENAI_API_KEY` = API key OpenAI untuk circuit-breaker failover (`gpt-5-mini`)
   - `ALIHMUAT_DEMO_KEY` = `techleague-ipb-2026`
3. Deploy — `src/db/index.ts` otomatis melakukan bootstrap 7 tabel dan *idempotent upsert* 14 pembeli koridor saat permintaan pertama masuk.

---

## 9. Roadmap Pasca-Kompetisi & Model Bisnis

- **Fase 1 (Bulan 1–3):** Pilot koridor padat **Jawa Barat → Jabodetabek** (Garut/Lembang/Indramayu → Cibitung/Karawang/Jakarta) dengan 10–20 *anchor secondary buyers* (pabrik sambal/saus, katering industri, *cold storage hub*) berbasis SLA serap Grade-B.
- **Fase 2 (Bulan 4–9):** Model SaaS B2B untuk koperasi & distributor (**Rp 990 rb–Rp 2,5 jt/bulan**, rata-rata ARPU Rp 1,5 jt/bln; petani **Rp 0 / gratis**; proyeksi *gross margin* **92,8%** dan **LTV:CAC 7,73×**) + integrasi webhook pelacak suhu armada (`McEasy` iTemp, `MileApp`).
- **Fase 3 (Bulan 10–18):** Ekspansi koridor Jawa Tengah/Timur → Surabaya/Bali serta integrasi data pasokan darurat bersama program **Fasilitasi Distribusi Pangan (FDP) Bapanas**.

### Tim Pengembang
- **Ketua Tim:** Faiz Abdurrachman *(lengkapi NIM & Universitas sebelum finalisasi registrasi)*
- **Anggota Tim:** *(lengkapi nama, NIM & peran anggota tim sebelum 4 Januari 2027)*
