# Quiz Arena — Phase 1 (MVP Core Game)

Game trivia multiplayer real-time berbasis web. Pemain masuk sebagai guest (tanpa daftar akun),
membuat room privat dengan kode 6 digit + link undangan, lalu bermain 2–8 orang dengan skor
yang dihitung server. Acuan: `QUIZ_ARENA_PLAN.md`.

## Menjalankan lokal

Syarat: Node.js ≥ 22 (memakai `node:sqlite` bawaan).

```bash
npm install
npm run seed     # impor 700 soal dari data/bank_soal.json (idempoten)
npm start        # server di http://localhost:3100
```

Buka `http://localhost:3100` di dua browser/tab berbeda untuk mencoba mabar.

## Konfigurasi (environment)

| Variabel | Default | Keterangan |
|---|---|---|
| `PORT` | `3100` | Port HTTP/WebSocket |
| `HOST` | `0.0.0.0` | Alamat listen |
| `DB_PATH` | `data/quiz-arena.db` | File SQLite |
| `BANK_PATH` | `data/bank_soal.json` | Bank soal untuk seed |
| `ADMIN_TOKEN` | (kosong = admin import nonaktif) | Token header `x-admin-token` untuk `POST /api/admin/questions/import` |

## Arsitektur

- `server/app.js` — Express + Socket.IO, room manager, state machine pertandingan.
- `server/game.js` — aturan murni: skor (100 + bonus kecepatan maks 50 + combo milestone), tie-break, transisi fase.
- `server/db.js` — SQLite (WAL): kategori, soal (kunci hanya di server), sesi guest, hasil match.
- `public/` — client mobile-first sesuai design token rencana; hanya merender state server dan mengirim input.
- Payload soal tidak pernah memuat kunci jawaban sebelum reveal. Jawaban divalidasi server
  (membership, ronde, deadline server, idempotency `requestId`, satu jawaban per ronde).

Keputusan teknis Phase 1 (rencana §16 menyatakan stack adalah usulan awal): frontend vanilla
JS modular tanpa build step agar ringan di koneksi seluler dan mudah di-deploy di STB/VPS kecil;
backend tetap Node + Socket.IO + SQLite sesuai rencana. Room state di memori server; hasil match
dipersist ke SQLite. Redis/multi-instance menyusul bila skala membutuhkan.

## Pengujian

```bash
npm test                                   # unit + integration (multi-client Socket.IO)
npm run backup                             # backup DB + verifikasi isi backup
BASE=http://127.0.0.1:3100 npm run loadtest  # 10 room × 8 pemain (server harus jalan)
```

Hasil uji dan checklist acceptance criteria: lihat `docs/ACCEPTANCE.md`.

## Deploy (STB/VPS)

1. Salin folder proyek ke server, `npm install --omit=dev`.
2. Set `ADMIN_TOKEN` kuat dan `PORT` bebas.
3. Jalankan sebagai service (systemd) di belakang reverse proxy HTTPS / Cloudflare Tunnel.
4. Jadwalkan `npm run backup` berkala; uji restore dengan membuka file backup.

Catatan kejujuran data: 700 soal seed lolos validasi format, tetapi belum diverifikasi faktanya
satu per satu dan difficulty adalah estimasi — statusnya `seed`, bukan soal terverifikasi.
