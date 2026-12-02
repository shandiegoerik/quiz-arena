# QUIZ ARENA — Game Design Document & Product Requirements

Versi 1.0 | Draft pengembangan | Bahasa Indonesia

## 1. Visi produk
Quiz Arena adalah game trivia sosial berbasis web/PWA yang memungkinkan pemain bermain sendiri atau mabar secara real-time. Fokus utama: masuk room melalui link WhatsApp tanpa instalasi, bermain cepat, bersaing, dan langsung rematch.

- Nama sementara: Quiz Arena.
- Tagline: Think Fast. Beat Your Friends.
- Target: remaja hingga dewasa.
- Mobile-first, responsif untuk desktop.
- Party Room: 2–8 pemain; durasi target 2–5 menit untuk 10 soal standar.
- Bahasa awal: Indonesia.
- Bank soal awal: 700 soal dalam 7 kategori (100 per kategori).

## 2. Prinsip produk
1. Mabar tanpa hambatan: guest login, kode room enam digit, link undangan.
2. Kompetisi adil: server menentukan waktu, jawaban dan skor.
3. Replayability: kategori acak, variasi mode, misi, dan rematch.
4. Tidak pay-to-win: kosmetik tidak memengaruhi kekuatan ranked.
5. Ringan, aksesibel, dan nyaman di koneksi seluler.

## 3. Mode permainan
| Mode | Pemain | Aturan | Fase |
|---|---|---|---|
| Solo Training | 1 | Latihan tanpa lawan | 1 |
| Party Classic | 2–8 | Skor tertinggi menang | 1 |
| Duel | 2 | Tantangan teman; matchmaking publik menyusul | 1/4 |
| Team Battle | 4/8 | Total skor tim 2v2 atau 4v4 | 3 |
| Last Man Standing | 2–8 | Tiga nyawa; salah/timeout mengurangi nyawa | 3 |
| Ranked | 2 | Matchmaking berdasarkan kemampuan, tanpa serangan | 4 |
| Tournament | Banyak room | Bracket eliminasi | 5 |

## 4. Gameplay dan alur room
1. Pemain login atau memasukkan nickname guest dan memilih avatar.
2. Host membuat room privat. Server menerbitkan kode unik dan link undangan.
3. Teman membuka link atau memasukkan kode; server memvalidasi kapasitas dan status room.
4. Host memilih mode, kategori, tingkat kesulitan, jumlah soal (5/10/20/30), timer (10/15/20/30 detik), dan power-up jika tersedia.
5. Pemain menekan Ready; host memulai ketika minimal dua pemain dan semua siap. Perubahan aturan mereset status ready.
6. Countdown 3–2–1; server mengirim soal dan deadline tanpa kunci jawaban.
7. Setiap pemain boleh mengirim satu jawaban per ronde. Jawaban terkunci setelah diterima server.
8. Ronde selesai ketika deadline tercapai atau semua pemain aktif menjawab. Tampilkan jawaban benar, penjelasan jika tersedia, skor dan posisi sementara.
9. Ulangi hingga jumlah soal selesai. Tampilkan podium, statistik, XP dan hadiah.
10. Rematch menggunakan room yang sama dengan set soal baru, atau keluar ke Home.

### State machine
`LOBBY → COUNTDOWN → QUESTION_OPEN → QUESTION_REVEAL → QUESTION_OPEN / MATCH_FINISHED → LOBBY / CLOSED`

- Pemain terlambat masuk menunggu rematch; tidak masuk ke pertandingan aktif.
- Putus koneksi: sesi dapat dilanjutkan dalam 30 detik dengan token reconnect; timer tetap berjalan.
- Host keluar di lobby: transfer host kepada anggota aktif terlama; saat pertandingan server tetap menjalankan ronde.
- Room kosong kedaluwarsa setelah 15 menit (default awal, configurable).
- Jika seluruh pemain putus saat pertandingan, selesaikan sebagai abandoned setelah grace period; jangan berikan reward kompetitif.
- Guest dapat bermain casual; akun diperlukan untuk menyimpan progression permanen dan ranked.

## 5. Sistem skor
- Benar: 100 poin dasar.
- Bonus kecepatan: `round(50 * clamp((limit_ms - elapsed_ms) / limit_ms, 0, 1))`.
- Combo: bonus 50 pada streak 3, 100 pada streak 5, 200 pada streak 10. Diberikan sekali saat milestone tercapai, bukan setiap ronde berikutnya. Salah/timeout mereset streak.
- Salah/timeout: 0.
- Double Point menggandakan skor ronde jika benar.
- Skor ronde tidak boleh negatif. Server menghitung dan menyimpan hasil secara atomik.
- Tie-break: jumlah benar terbanyak, lalu total waktu jawaban benar terendah; jika masih sama, juara bersama (Sudden Death opsional fase berikutnya).
- Team Battle: jumlah skor anggota tim. Survival: jika seluruh pemain tersisa gugur bersamaan, gunakan tie-break.

## 6. Power-up (fase 3)
Maksimal tiga penggunaan per pemain per pertandingan; efek diselesaikan server. Host dapat menonaktifkan. Ranked tidak menggunakan power-up pada versi awal.

| Item | Efek |
|---|---|
| Freeze | Kunci tombol jawaban target yang belum menjawab selama 2 detik |
| 50:50 | Hilangkan dua opsi salah untuk pengguna |
| Bomb | Kurangi 20% poin ronde target |
| Shield | Blokir satu serangan |
| Double Point | Gandakan poin ronde jika benar |
| Shuffle | Acak opsi target yang belum menjawab tanpa mengubah identitas opsi |
| Extra Time | Tambah deadline pribadi 5 detik; reveal menunggu deadline aktif terakhir |
| Extra Life | Tambah satu nyawa khusus survival |
| Hint | Tampilkan petunjuk yang telah divalidasi; hanya untuk soal yang memilikinya |

Aturan balancing: efek tidak berlaku pada ronde yang telah selesai, tidak boleh menumpuk Freeze, serangan target harus tervalidasi, item tidak bisa dibeli untuk memperoleh keuntungan ranked. Uji durasi dan efek sebelum rilis.

## 7. Progression dan ekonomi
Level akun mengukur aktivitas, RP mengukur kompetensi ranked. XP dan koin diperoleh melalui pertandingan/misi yang sah. Reward idempotent agar reconnect tidak menggandakan hadiah.

| Rank | RP |
|---|---|
| Bronze | 0–499 |
| Silver | 500–999 |
| Gold | 1000–1999 |
| Platinum | 2000–3499 |
| Diamond | 3500–4999 |
| Master | 5000–6999 |
| Grandmaster | 7000–9999 |
| Legend | 10000+ |

Unlock usulan: Lv1 Solo/Party, Lv3 Duel publik, Lv5 Ranked, Lv10 Team Battle, Lv15 frame avatar, Lv20 Survival, Lv25 emote, Lv30 Tournament, Lv50 avatar eksklusif. Mode casual yang telah dirilis tetap dapat diakses via undangan host. Kurva XP dan formula perubahan RP perlu balancing; jangan hardcode sebelum playtest.

Misi harian: main 3 pertandingan (+100 XP), benar 20 soal (+150 XP), menang melawan teman (+200 XP), combo 5 (+250 XP). Reset harian Asia/Jakarta. Achievement: On Fire (5 kemenangan beruntun), Genius (100 benar), Speed Demon (benar <1 detik), Perfect Game, Social Butterfly (20 teman), The Champion (100 kemenangan).

## 8. Fitur sosial
Friend request dan friend list (online/offline/in game), invite dari lobby, link WhatsApp, quick chat dan emote, rematch, head-to-head, riwayat pertandingan, leaderboard teman/global, share kartu hasil, block/mute/report. Gunakan quick chat preset sebelum chat bebas untuk mengurangi beban moderasi. Guild dan club pada fase 5.

## 9. UI/UX dan screen specification
Navigasi utama: Home, Play, Friends, Leaderboard, Profile. Navigasi bawah disembunyikan saat pertandingan untuk fokus. Gunakan layout desktop adaptif, bukan sekadar memperbesar layar HP.

| Screen | Komponen dan perilaku |
|---|---|
| Splash | Logo, loading, retry jika gagal |
| Login/Register | Akun atau guest, validasi input |
| Onboarding | Nickname, avatar, tutorial singkat |
| Home | Avatar, level, XP, koin, Main Sekarang, Mabar Teman, misi |
| Play | Kartu mode dan status locked/unlocked |
| Categories | Grid kategori, jumlah soal, filter difficulty |
| Create Room | Pengaturan room dan tombol buat |
| Join Room | Input kode 6 digit, validasi, paste link |
| Lobby | Kode, salin/share, 8 slot, host crown, Ready, pengaturan, kick host |
| Matchmaking | Status pencarian, estimasi hanya jika tersedia, cancel |
| Gameplay | Nomor soal, timer, skor/avatar lawan, pertanyaan, empat opsi besar, power-up |
| Round Result | Jawaban benar/salah, pembahasan, perubahan skor |
| Match Result | Podium, peringkat semua pemain, akurasi, XP, Rematch/Share |
| Friends | Pencarian ID, request, invite, status online |
| Leaderboard | Tab teman/global, rank sendiri, filter musim |
| Profile | Avatar, level, statistik, riwayat |
| Inventory/Shop | Kosmetik, preview, equip, konfirmasi pembelian |
| Missions/Achievements | Progress, reward, claim bila berlaku |
| Settings | Audio, reduced motion, privasi, akun |
| Admin | CRUD soal/kategori, import, review laporan dan pengguna |

### Design tokens
| Token | Nilai |
|---|---|
| Background | #0B1026 |
| Surface | #1A2142 |
| Primary | #7C3AED |
| Secondary | #0EA5E9 |
| Reward | #FBBF24 |
| Success | #22C55E |
| Error | #EF4444 |
| Text | #F8FAFC |
| Muted | #94A3B8 |

Font: Fredoka Bold untuk heading, Plus Jakarta Sans untuk UI, Rajdhani Bold untuk skor/timer. Gunakan fallback system font. Radius 12–20px, spacing kelipatan 4/8px, target sentuh minimum 44px. Avatar kartun, ikon konsisten, ilustrasi ringan. Gunakan ikon dan label benar/salah selain warna. Pastikan kontras teks, keyboard navigation, focus visible, safe area mobile, reduced motion, mute sound, dan tampilan loading/error/empty/reconnecting. Animasi countdown, combo, XP, confetti hanya jika diaktifkan; jangan mengganggu proses menjawab.

## 10. Bank soal dan CMS
| Kategori | Jumlah awal |
|---|---:|
| Geografi Dunia | 100 |
| Sains dan Kimia | 100 |
| Matematika | 100 |
| Bahasa Inggris | 100 |
| Kosakata Indonesia | 100 |
| Teknologi dan Komputer | 100 |
| Logika dan Pola Angka | 100 |
| Total | 700 |

Sumber awal: `bank_soal.json`, `bank_soal.csv`, `bank_soal.sqlite` dari paket database sebelumnya. Import sebagai seed, jangan langsung publish semua tanpa review.

Skema impor: id, category_id, question, options[4], correct_index (0–3), difficulty (easy/medium/hard). Tambahkan explanation, hint, source_url, status (draft/review/published/archived), version, updated_at. Validasi empat opsi unik, satu jawaban benar, kategori valid, ID unik, tidak kosong, tidak ambigu, review fakta dan duplikasi semantik. Gunakan snapshot versi soal selama pertandingan agar edit admin tidak mengubah hasil. Acak soal dan opsi dengan pemetaan ID stabil; hindari pengulangan dalam satu match. Jika pool kurang, tampilkan batas jumlah soal.

Target ekspansi menjadi 2.000 soal: Pengetahuan Umum Indonesia, Sejarah, Olahraga, Otomotif, Film/Serial, Anime/Manga, Video Game, Musik, Kuliner, Hewan/Tumbuhan, Astronomi, Tebak-tebakan Lucu, Teka-teki Logika (100 soal per kategori tambahan).

## 11. Arsitektur teknis
- Frontend: React, Vite, TypeScript, Tailwind CSS, Motion; PWA untuk instalasi opsional.
- Backend: Node.js, Express, Socket.IO.
- Database awal: SQLite dengan foreign keys, WAL, migration, backup berkala; PostgreSQL jika kebutuhan skala meningkat.
- Room state awal: server memory; persist hasil dan checkpoint penting. Redis/adapter Socket.IO saat multi-instance.
- Auth: guest session dan akun; token sesi aman, password di-hash menggunakan algoritme yang sesuai.
- Deployment: VPS atau self-hosted, HTTPS melalui reverse proxy/Cloudflare Tunnel. STB HG860P opsional jika lingkungan OS/CPU mendukung; benchmark terlebih dahulu.
- Jangan cache API pertandingan/kunci jawaban pada service worker. Aset statis boleh di-cache dengan versi.

Alur: `Client PWA ⇄ HTTPS/WebSocket ⇄ Authoritative Game Server ⇄ SQLite`. Server menjadi sumber kebenaran untuk deadline, room membership, jawaban, skor, reward dan hasil. Client hanya menampilkan state dan mengirim input.

### Struktur repository usulan
```text
quiz-arena/
  apps/web/          # UI, routes, state, PWA
  apps/server/       # REST, Socket.IO, game engine, auth
  packages/shared/   # types dan event contracts tanpa kunci jawaban
  db/migrations/
  db/seeds/
  assets/
  tests/
  docs/
  .env.example
  README.md
```

### Tabel database
- users, user_stats, categories, questions, question_options (atau JSON options), friendships.
- rooms, room_players, matches, match_questions, match_players, match_answers.
- achievements, user_achievements, missions, user_missions, inventory, transactions, reports.
- Session/reconnect tokens disimpan secara aman; indeks room code, category/status, match/user; unique constraint match/question/player untuk mencegah jawaban ganda. Transaksi atomik untuk hasil dan reward.

### Kontrak API awal
| Method | Endpoint | Fungsi |
|---|---|---|
| POST | /api/auth/guest | Membuat sesi guest |
| POST | /api/auth/register | Membuat akun |
| POST | /api/auth/login | Login |
| GET | /api/me | Profil sendiri |
| GET | /api/categories | Kategori dan jumlah soal published |
| POST | /api/rooms | Buat room |
| POST | /api/rooms/join | Join menggunakan kode |
| GET | /api/matches/:id | Hasil sesuai hak akses |
| GET | /api/leaderboard | Peringkat (fase berikutnya) |
| POST | /api/admin/questions/import | Import terotorisasi |

### Event Socket.IO
Client → server: `room:join`, `room:ready`, `room:update_settings`, `room:leave`, `match:start`, `answer:submit`, `match:rematch`, `session:resume`, `reaction:send`, `powerup:use` (fase 3).

Server → client: `room:state`, `match:countdown`, `question:open`, `answer:ack`, `round:reveal`, `match:finished`, `session:resumed`, `game:error`.

Payload pertanyaan: match_id, round_id, question_text, option IDs/text, category, deadline_at, server_now. Tidak mengirim correct_index/hint sebelum diizinkan. Jawaban: match_id, round_id, option_id, request_id. Validasi sesi, membership, ronde, deadline, idempotency. Ack tidak mengungkap benar/salah sebelum reveal. Snapshot room dikirim setelah reconnect.

## 12. Keamanan, reliabilitas, dan fair play
- HTTPS, validasi input, rate limit join/login/answer, room code acak dan pembatasan brute force.
- Hak akses admin terpisah; jangan taruh secret atau bank soal lengkap di frontend.
- Lindungi data pribadi, escape nickname/chat untuk mencegah XSS; kontrol CORS/origin dan sesi WebSocket.
- Server clock authoritative; client countdown disinkronkan, toleransi jaringan harus diuji dan diterapkan konsisten.
- Jangan mengklaim anti-cheat sempurna: pencarian jawaban eksternal tetap mungkin. Deteksi anomali dan sediakan laporan.
- Backup database, restore test, health check, logging tanpa token/kunci jawaban, metrics koneksi dan latency.
- Target awal usulan: uji 10 room x 8 pemain, ukur penggunaan RAM/CPU, latency dan error sebelum menetapkan kapasitas hosting.

## 13. Roadmap
### Fase 1 — MVP Core Game
Auth/guest, avatar dasar, UI Home, impor soal, Solo, room privat, duel teman, Ready, real-time 2–8 pemain, timer/skor, hasil, reconnect, rematch, admin import dasar. Prioritas: Party Room lancar dari dua perangkat berbeda.

### Fase 2 — Social Update
Friend list, invite dari daftar teman, quick chat, emote, history, leaderboard teman, XP/level.

### Fase 3 — Party Expansion
Power-up, Team Battle, Survival, daily mission, achievement, kosmetik/avatar.

### Fase 4 — Competitive
Ranked, public matchmaking, RP/season, leaderboard global, anti-cheat dan balancing.

### Fase 5 — Expansion
Tournament, guild, season pass kosmetik, bank soal 2.000+, custom quiz dengan moderasi, event mingguan, Boss Battle, Category Roulette, Mystery Round, Sudden Death, Revenge Match, Couple Battle, Bet Your Point (poin game tanpa nilai uang).

## 14. Acceptance criteria MVP
- [ ] Guest dapat membuat room dan membagikan link yang bisa dibuka di perangkat lain.
- [ ] 2–8 pemain bisa join; room penuh, kode salah, dan nickname duplikat ditangani.
- [ ] Hanya host dapat mengubah pengaturan/memulai; minimal dua pemain siap.
- [ ] Semua client melihat soal/ronde/deadline yang sama.
- [ ] Tidak ada kunci jawaban dalam payload sebelum reveal.
- [ ] Double submit, jawaban setelah deadline, dan option ID invalid ditolak.
- [ ] Skor server sesuai formula; tie-break deterministik.
- [ ] Timeout dan pemain disconnect tidak menyebabkan match macet.
- [ ] Reconnect memulihkan status tanpa duplikasi skor.
- [ ] Hasil dan rematch berfungsi di room yang sama dengan set soal baru.
- [ ] Import seed 700 soal tervalidasi; soal belum direview tidak dianggap telah terverifikasi.
- [ ] UI nyaman pada viewport 360px dan desktop; loading, error, offline dan reduced motion diuji.
- [ ] Backup/restore berhasil; uji multi-device dan load test terdokumentasi.

## 15. Arahan untuk coding agent
1. Audit seed dan dokumentasikan hasil; jangan mengarang data yang belum tersedia.
2. Buat scaffold, schema migration, auth dan seed import dengan test.
3. Implementasi game engine server dan unit test state machine/scoring sebelum mempercantik UI.
4. Implementasi room, Socket.IO, reconnect dan integration tests.
5. Bangun UI mobile-first sesuai design system; sambungkan state nyata, hindari tombol dummy pada MVP.
6. Uji end-to-end menggunakan beberapa browser/perangkat, termasuk latency, host leave dan timeout.
7. Tambahkan admin dasar, deployment guide, .env.example dan README langkah menjalankan aplikasi.
8. Jangan lanjut fitur fase berikutnya sebelum acceptance criteria MVP terpenuhi. Catat keputusan teknis, batasan, dan hasil test.

## 16. Keputusan terbuka dan batasan
Nama, palette, stack, kapasitas room, timer, formula skor, dan rank merupakan usulan awal, bukan keputusan final pemilik produk. Model hosting belum dipilih. Bank soal sebelumnya belum diverifikasi faktanya satu per satu; difficulty merupakan estimasi. UI sebelumnya merupakan mockup visual, bukan aplikasi berfungsi. Dokumen ini adalah rencana implementasi, bukan bukti backend atau multiplayer telah dibuat. Target performa, ekonomi XP/RP, power-up, dan moderasi perlu playtest sebelum produksi.
