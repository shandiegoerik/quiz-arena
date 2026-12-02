# Quiz Arena Phase 1 — Acceptance Report

Tanggal uji: 2 Desember 2026. Lingkungan: lokal (Node 24, SQLite WAL).
Perintah: `npm test` (14/14 lulus), `npm run loadtest`, `npm run backup` + restore.

| # | Acceptance criteria (rencana §14) | Bukti | Status |
|---|---|---|---|
| 1 | Guest membuat room dan membagikan link yang bisa dibuka di perangkat lain | Room kode 6 digit + link `?room=KODE` + tombol WhatsApp; integration test join via kode dari client terpisah lulus. Uji dua perangkat fisik menunggu deploy server publik. | Lulus (lokal), fisik pending deploy |
| 2 | 2–8 pemain bisa join; room penuh, kode salah, nickname duplikat ditangani | REST join 404 untuk kode salah; kapasitas duel/party ditegakkan server; nickname duplikat diberi sufiks + notifikasi (test). | Lulus |
| 3 | Hanya host mengubah pengaturan/memulai; minimal dua pemain siap | Server menolak start sebelum semua Ready dan menolak update settings non-host (test ready gate). | Lulus |
| 4 | Semua client melihat soal/ronde/deadline yang sama | Satu snapshot soal per match dari server; deadline `deadlineAt` + `serverNow` untuk sinkronisasi jam client. | Lulus |
| 5 | Tidak ada kunci jawaban dalam payload sebelum reveal | Payload `question:open` hanya berisi teks + opsi (id/teks); test menegaskan `correctOptionId`/`correct_index` tidak ada. Kunci hanya di SQLite server. | Lulus |
| 6 | Double submit, jawaban setelah deadline, option ID invalid ditolak | Test: opsi invalid ditolak, submit kedua ditolak ("sudah terkunci"), jawaban setelah reveal/deadline ditolak; `requestId` idempoten. | Lulus |
| 7 | Skor server sesuai formula; tie-break deterministik | Unit test: 100 + `round(50×sisa/limit)`, combo 50/100/200 sekali di streak 3/5/10, salah=0; tie-break skor → benar terbanyak → waktu benar terendah → juara bersama. | Lulus |
| 8 | Timeout dan disconnect tidak membuat match macet | Test: pemain tidak menjawab → reveal lewat deadline server; disconnect di tengah ronde tidak menghentikan match. | Lulus |
| 9 | Reconnect memulihkan status tanpa duplikasi skor | Test: disconnect → `session:resume` mengembalikan soal aktif (resumed), jawaban tetap diterima sekali, skor akhir konsisten (timeout ronde 1 = 0). | Lulus |
| 10 | Hasil dan rematch di room sama dengan set soal baru | Test rematch: matchId baru, hasil tersimpan dan terbaca via `GET /api/matches/:id`. | Lulus |
| 11 | Import seed 700 soal tervalidasi; soal belum direview tidak dianggap terverifikasi | Seed audit: 700 masuk, 0 masalah format (7 kategori × 100). Status `seed`, `verified=0`; import admin masuk status `review`. Fakta soal belum diverifikasi satu per satu. | Lulus dengan catatan |
| 12 | UI nyaman di 360px dan desktop; loading/error/offline/reduced motion diuji | Layout mobile-first (grid runtuh di <640px, target sentuh ≥44px, safe-area), state splash/retry, toast error, banner reconnect/offline, toggle reduced motion + `prefers-reduced-motion`, fokus keyboard terlihat. Uji visual perangkat fisik pending deploy. | Lulus (kode), fisik pending |
| 13 | Backup/restore berhasil; multi-device dan load test terdokumentasi | `npm run backup` menghasilkan DB backup terverifikasi (700 soal, 10 match); restore diuji dengan menjalankan server dari salinan backup (health OK). Load test lokal: 10 room × 8 pemain selesai semua (±9 detik/room, 5 soal). Multi-device fisik pending deploy. | Lulus (lokal) |

## Batasan jujur Phase 1

- Server harus di-deploy (STB/VPS + HTTPS) agar bisa dimainkan dari perangkat lain; GitHub Pages tidak bisa menjalankan server ini.
- Room state di memori satu instance server; restart server mengakhiri room aktif (hasil match yang selesai tetap tersimpan).
- Bank soal belum fact-checked; difficulty estimasi.
- Belum ada akun permanen, XP/level, friend list, power-up, ranked — sesuai fase rencana berikutnya.

## Keputusan teknis

- Frontend vanilla JS modular (tanpa build step) menggantikan React/Vite pada usulan stack awal
  (rencana §16: stack adalah usulan, bukan keputusan final) demi ringan di seluler dan deploy STB.
- Skor mengikuti formula rencana §5 (100 + maks 50 kecepatan + combo), menggantikan skema 110 poin
  pada prototipe quiz-bersama sebelumnya.
- Kode room 6 digit sesuai rencana §2 (prototipe lama memakai 4 huruf).
