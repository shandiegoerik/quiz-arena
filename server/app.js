'use strict';
/**
 * Quiz Arena — authoritative game server (Phase 1 MVP).
 * The server owns membership, deadlines, answers and scores (plan §11).
 * Question payloads never include the correct option before reveal.
 */
const express = require('express');
const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const { Server } = require('socket.io');
const { openDb, importBank, listCategories, drawQuestions, poolSize, validateQuestion } = require('./db');
const { scoreAnswer, rankPlayers, shuffle, canTransition } = require('./game');

const AVATARS = ['🦊', '🐼', '🦁', '🐯', '🐸', '🦉', '🐙', '🦄', '🐲', '🤖', '👾', '🦸'];
const QUESTION_COUNTS = [5, 10, 20, 30];
const TIMERS = [10, 15, 20, 30];
const DIFFICULTIES = ['all', 'easy', 'medium', 'hard'];
const MODES = ['party', 'duel', 'solo'];
const MAX_PLAYERS = 8;
const RECONNECT_GRACE_MS = 30000;
const ROOM_EMPTY_TTL_MS = 15 * 60 * 1000;
const COUNTDOWN_MS = Number(process.env.QA_COUNTDOWN_MS || 3000);
const REVEAL_MS = Number(process.env.QA_REVEAL_MS || 4000);

function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function cleanNickname(raw) {
  return String(raw || '').replace(/[<>"'`]/g, '').trim().slice(0, 20);
}

function makeRoomCode(rooms) {
  for (let i = 0; i < 200; i += 1) {
    const code = String(crypto.randomInt(100000, 1000000));
    if (!rooms.has(code)) return code;
  }
  throw new Error('Tidak dapat membuat kode room');
}

function defaultSettings() {
  return { mode: 'party', categoryId: 'all', difficulty: 'all', questionCount: 10, timerSeconds: 15 };
}

function validateSettings(input, db) {
  const s = { ...defaultSettings(), ...(input || {}) };
  if (!MODES.includes(s.mode)) return { error: 'Mode tidak valid' };
  if (!QUESTION_COUNTS.includes(s.questionCount)) return { error: 'Jumlah soal tidak valid' };
  if (!TIMERS.includes(s.timerSeconds)) return { error: 'Timer tidak valid' };
  if (!DIFFICULTIES.includes(s.difficulty)) return { error: 'Kesulitan tidak valid' };
  const cats = listCategories(db);
  if (s.categoryId !== 'all' && !cats.some(c => c.id === s.categoryId)) return { error: 'Kategori tidak valid' };
  const pool = poolSize(db, s);
  if (pool < s.questionCount) {
    return { error: `Soal tersedia hanya ${pool} untuk pilihan ini. Kurangi jumlah soal atau ganti filter.` };
  }
  return { settings: s };
}

function createApp({ dbPath, bankPath, adminToken, now = Date.now } = {}) {
  const db = openDb(dbPath);
  const seedReport = (() => {
    const existing = db.prepare('SELECT COUNT(*) AS n FROM questions').get().n;
    if (existing > 0 || !bankPath) return { inserted: 0, skipped: 0, problems: [], alreadySeeded: existing > 0 };
    const bank = JSON.parse(require('node:fs').readFileSync(bankPath, 'utf8'));
    return importBank(db, bank, { status: 'seed' });
  })();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  const BASE_PATH = String(process.env.BASE_PATH || '').replace(/\/$/, '');
  app.use(BASE_PATH || '/', express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h', index: 'index.html' }));

  // ---- simple in-memory rate limits (join / guest / answer) ----
  const buckets = new Map();
  function rateLimited(key, limit, windowMs) {
    const t = now();
    const arr = (buckets.get(key) || []).filter(ts => t - ts < windowMs);
    arr.push(t);
    buckets.set(key, arr);
    return arr.length > limit;
  }

  // ---- REST API ----
  app.get(`${BASE_PATH}/api/health`, (req, res) => {
    res.json({ ok: true, rooms: rooms.size, questions: db.prepare('SELECT COUNT(*) AS n FROM questions').get().n });
  });

  app.post(`${BASE_PATH}/api/auth/guest`, (req, res) => {
    if (rateLimited(`guest:${req.ip}`, Number(process.env.QA_GUEST_RATE_LIMIT || 20), 60000)) return res.status(429).json({ error: 'Terlalu banyak percobaan. Coba lagi sebentar.' });
    const nickname = cleanNickname(req.body && req.body.nickname);
    const avatar = AVATARS.includes(req.body && req.body.avatar) ? req.body.avatar : AVATARS[0];
    if (nickname.length < 2) return res.status(400).json({ error: 'Nickname minimal 2 karakter.' });
    const id = crypto.randomUUID();
    const token = crypto.randomBytes(24).toString('hex');
    db.prepare('INSERT INTO guest_sessions (id, nickname, avatar, token_hash) VALUES (?, ?, ?, ?)')
      .run(id, nickname, avatar, sha256(token));
    return res.json({ user: { id, nickname, avatar }, token });
  });

  app.get(`${BASE_PATH}/api/categories`, (req, res) => {
    res.json({ categories: listCategories(db), avatars: AVATARS, questionCounts: QUESTION_COUNTS, timers: TIMERS });
  });

  app.post(`${BASE_PATH}/api/rooms/join`, (req, res) => {
    if (rateLimited(`join:${req.ip}`, 30, 60000)) return res.status(429).json({ error: 'Terlalu banyak percobaan kode. Tunggu sebentar.' });
    const code = String((req.body && req.body.code) || '').replace(/\D/g, '').slice(0, 6);
    const room = rooms.get(code);
    if (!room) return res.status(404).json({ error: 'Room tidak ditemukan. Cek lagi kodenya.' });
    if (room.players.size >= roomCapacity(room)) return res.status(409).json({ error: 'Room sudah penuh (maks 8 pemain).' });
    return res.json({ ok: true, code, phase: room.phase });
  });

  app.post(`${BASE_PATH}/api/admin/questions/import`, (req, res) => {
    if (!adminToken) return res.status(503).json({ error: 'Admin import nonaktif (ADMIN_TOKEN belum diset).' });
    if (req.get('x-admin-token') !== adminToken) return res.status(401).json({ error: 'Token admin salah.' });
    const bank = req.body || {};
    if (!Array.isArray(bank.questions)) return res.status(400).json({ error: 'Format bank tidak valid.' });
    const report = importBank(db, bank, { status: 'review' });
    return res.json({ ok: true, report });
  });

  app.get(`${BASE_PATH}/api/matches/:id`, (req, res) => {
    const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match tidak ditemukan.' });
    const players = db.prepare('SELECT nickname, avatar, score, correct_count, total_correct_ms, rank FROM match_players WHERE match_id = ? ORDER BY rank, score DESC').all(req.params.id);
    return res.json({ match, players });
  });

  // ---- rooms / realtime ----
  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin: false }, path: `${BASE_PATH}/socket.io` });
  const rooms = new Map();

  function roomCapacity(room) {
    if (room.settings.mode === 'solo') return 1;
    if (room.settings.mode === 'duel') return 2;
    return MAX_PLAYERS;
  }

  function publicPlayer(p) {
    return {
      id: p.id, nickname: p.nickname, avatar: p.avatar, ready: p.ready,
      connected: p.connected, isHost: p.id === rooms.get(p.roomCode).hostId,
      waiting: p.waiting, score: p.score, streak: p.streak,
      answered: Boolean(p.currentAnswer)
    };
  }

  function roomState(room) {
    return {
      code: room.code,
      phase: room.phase,
      hostId: room.hostId,
      settings: room.settings,
      capacity: roomCapacity(room),
      players: [...room.players.values()].sort((a, b) => a.joinedAt - b.joinedAt).map(publicPlayer),
      serverNow: now()
    };
  }

  function broadcast(room) {
    io.to(room.code).emit('room:state', roomState(room));
  }

  function setPhase(room, next) {
    if (!canTransition(room.phase, next)) return false;
    room.phase = next;
    return true;
  }

  function clearRoomTimers(room) {
    for (const t of room.timers) clearTimeout(t);
    room.timers = [];
  }

  function later(room, ms, fn) {
    const t = setTimeout(fn, ms);
    room.timers.push(t);
    return t;
  }

  function uniqueNickname(room, nickname, selfId) {
    const taken = new Set([...room.players.values()].filter(p => p.id !== selfId).map(p => p.nickname.toLowerCase()));
    if (!taken.has(nickname.toLowerCase())) return nickname;
    let i = 2;
    while (taken.has(`${nickname} ${i}`.toLowerCase())) i += 1;
    return `${nickname} ${i}`.slice(0, 20);
  }

  function transferHostIfNeeded(room) {
    const host = room.players.get(room.hostId);
    if (host && host.connected) return;
    const candidates = [...room.players.values()].filter(p => p.connected).sort((a, b) => a.joinedAt - b.joinedAt);
    if (candidates.length) room.hostId = candidates[0].id;
  }

  function removePlayer(room, player, { immediate = false } = {}) {
    if (!room.players.has(player.id)) return;
    const finishRemoval = () => {
      if (player.connected) return; // reconnected during grace
      room.players.delete(player.id);
      if (room.players.size === 0) {
        clearRoomTimers(room);
        later(room, ROOM_EMPTY_TTL_MS, () => { if (room.players.size === 0) rooms.delete(room.code); });
        return;
      }
      transferHostIfNeeded(room);
      broadcast(room);
      maybeReveal(room);
      checkAbandoned(room);
    };
    if (immediate || room.phase === 'LOBBY') {
      player.connected = false;
      finishRemoval();
    } else {
      later(room, RECONNECT_GRACE_MS, finishRemoval);
    }
  }

  function checkAbandoned(room) {
    if (!room.match || room.phase === 'LOBBY' || room.phase === 'MATCH_FINISHED') return;
    const anyConnected = [...room.players.values()].some(p => p.connected && !p.waiting);
    if (!anyConnected) {
      later(room, RECONNECT_GRACE_MS, () => {
        const stillNone = ![...room.players.values()].some(p => p.connected && !p.waiting);
        if (stillNone && room.match && room.phase !== 'MATCH_FINISHED') finishMatch(room, 'abandoned');
      });
    }
  }

  function startMatch(room) {
    const active = [...room.players.values()].filter(p => !p.waiting);
    const drawn = drawQuestions(db, room.settings);
    if (drawn.length < room.settings.questionCount) return { error: 'Soal tidak cukup untuk pengaturan ini.' };
    const questions = drawn.map(q => {
      const optionIds = shuffle(q.options.map((text, idx) => ({ id: `o${idx}`, text, correct: idx === q.correctIndex })));
      return {
        id: q.id, categoryId: q.categoryId, difficulty: q.difficulty, text: q.question,
        options: optionIds.map(o => ({ id: o.id, text: o.text })),
        correctOptionId: optionIds.find(o => o.correct).id,
        explanation: q.explanation
      };
    });
    for (const p of active) {
      p.score = 0; p.streak = 0; p.correctCount = 0; p.totalCorrectMs = 0; p.currentAnswer = null; p.ready = false;
    }
    room.match = {
      id: crypto.randomUUID(),
      questions,
      roundIndex: -1,
      deadlineAt: null,
      openAt: null,
      answers: new Map(),
      requestIds: new Set(),
      startedAt: new Date(now()).toISOString()
    };
    db.prepare(`INSERT INTO matches (id, room_code, mode, category_id, difficulty, question_count, timer_seconds, status, started_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'playing', ?)`)
      .run(room.match.id, room.code, room.settings.mode, room.settings.categoryId, room.settings.difficulty,
        room.settings.questionCount, room.settings.timerSeconds, room.match.startedAt);
    setPhase(room, 'COUNTDOWN');
    broadcast(room);
    io.to(room.code).emit('match:countdown', { startsAt: now() + COUNTDOWN_MS, serverNow: now(), countdownMs: COUNTDOWN_MS });
    later(room, COUNTDOWN_MS, () => openQuestion(room));
    return { ok: true };
  }

  function openQuestion(room) {
    if (!room.match) return;
    room.match.roundIndex += 1;
    const q = room.match.questions[room.match.roundIndex];
    const limitMs = room.settings.timerSeconds * 1000;
    room.match.openAt = now();
    room.match.deadlineAt = room.match.openAt + limitMs;
    room.match.answers = new Map();
    room.match.requestIds = new Set();
    for (const p of room.players.values()) p.currentAnswer = null;
    setPhase(room, 'QUESTION_OPEN');
    broadcast(room);
    io.to(room.code).emit('question:open', {
      matchId: room.match.id,
      roundIndex: room.match.roundIndex,
      totalRounds: room.match.questions.length,
      questionText: q.text,
      options: q.options,
      categoryId: q.categoryId,
      difficulty: q.difficulty,
      deadlineAt: room.match.deadlineAt,
      serverNow: now(),
      limitMs
    });
    later(room, limitMs, () => revealRound(room));
  }

  function activePlayers(room) {
    return [...room.players.values()].filter(p => !p.waiting);
  }

  function maybeReveal(room) {
    if (room.phase !== 'QUESTION_OPEN' || !room.match) return;
    const pending = activePlayers(room).filter(p => p.connected && !room.match.answers.has(p.id));
    if (pending.length === 0) later(room, 350, () => revealRound(room));
  }

  function revealRound(room) {
    if (room.phase !== 'QUESTION_OPEN' || !room.match) return;
    clearRoomTimers(room);
    const q = room.match.questions[room.match.roundIndex];
    const limitMs = room.settings.timerSeconds * 1000;
    const results = [];
    for (const p of activePlayers(room)) {
      const ans = room.match.answers.get(p.id);
      const correct = Boolean(ans && ans.optionId === q.correctOptionId);
      const elapsed = ans ? ans.elapsedMs : null;
      const scored = scoreAnswer({ correct, elapsedMs: elapsed || limitMs, limitMs, streakBefore: p.streak });
      p.score += scored.points;
      p.streak = scored.streakAfter;
      if (correct) { p.correctCount += 1; p.totalCorrectMs += elapsed; }
      p.lastPoints = scored.points;
      results.push({
        playerId: p.id, optionId: ans ? ans.optionId : null, correct,
        points: scored.points, base: scored.base, speed: scored.speed, combo: scored.combo,
        elapsedMs: elapsed, score: p.score, streak: p.streak
      });
      db.prepare(`INSERT OR IGNORE INTO match_answers (match_id, round_index, user_id, question_id, option_id, correct, elapsed_ms, points)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(room.match.id, room.match.roundIndex, p.id, q.id, ans ? ans.optionId : null, correct ? 1 : 0, elapsed, scored.points);
    }
    setPhase(room, 'QUESTION_REVEAL');
    broadcast(room);
    io.to(room.code).emit('round:reveal', {
      roundIndex: room.match.roundIndex,
      correctOptionId: q.correctOptionId,
      explanation: q.explanation || null,
      results,
      standings: rankPlayers(activePlayers(room).map(p => ({
        id: p.id, nickname: p.nickname, avatar: p.avatar, score: p.score,
        correctCount: p.correctCount, totalCorrectMs: p.totalCorrectMs, joinedAt: p.joinedAt
      }))),
      serverNow: now()
    });
    const isLast = room.match.roundIndex >= room.match.questions.length - 1;
    later(room, REVEAL_MS, () => { if (isLast) finishMatch(room, 'finished'); else openQuestion(room); });
  }

  function finishMatch(room, status) {
    if (!room.match) return;
    clearRoomTimers(room);
    const standings = rankPlayers(activePlayers(room).map(p => ({
      id: p.id, nickname: p.nickname, avatar: p.avatar, score: p.score,
      correctCount: p.correctCount, totalCorrectMs: p.totalCorrectMs, joinedAt: p.joinedAt,
      accuracy: room.match.questions.length ? Math.round((p.correctCount / room.match.questions.length) * 100) : 0
    })));
    db.prepare("UPDATE matches SET status = ?, finished_at = ? WHERE id = ?")
      .run(status, new Date(now()).toISOString(), room.match.id);
    const insertP = db.prepare(`INSERT OR REPLACE INTO match_players
      (match_id, user_id, nickname, avatar, score, correct_count, total_correct_ms, rank) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const s of standings) insertP.run(room.match.id, s.id, s.nickname, s.avatar, s.score, s.correctCount, s.totalCorrectMs, s.rank);
    setPhase(room, 'MATCH_FINISHED');
    for (const p of room.players.values()) { p.waiting = false; p.ready = false; p.currentAnswer = null; }
    const finishedId = room.match.id;
    room.match = null;
    broadcast(room);
    io.to(room.code).emit('match:finished', { matchId: finishedId, status, standings, serverNow: now() });
  }

  function fail(socket, message) {
    socket.emit('game:error', { message });
  }

  io.use((socket, next) => {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (!token) return next(new Error('Sesi tidak valid. Masuk lagi sebagai guest.'));
    const user = db.prepare('SELECT id, nickname, avatar FROM guest_sessions WHERE token_hash = ?').get(sha256(String(token)));
    if (!user) return next(new Error('Sesi tidak valid. Masuk lagi sebagai guest.'));
    socket.data.user = user;
    return next();
  });

  io.on('connection', socket => {
    const user = socket.data.user;

    socket.on('room:create', payload => {
      const { settings, error } = validateSettings(payload && payload.settings, db);
      if (error) return fail(socket, error);
      const code = makeRoomCode(rooms);
      const room = {
        code, hostId: user.id, phase: 'LOBBY', settings,
        players: new Map(), match: null, timers: [], createdAt: now()
      };
      rooms.set(code, room);
      const player = {
        id: user.id, nickname: user.nickname, avatar: user.avatar, ready: true, connected: true,
        joinedAt: now(), waiting: false, score: 0, streak: 0, correctCount: 0, totalCorrectMs: 0,
        currentAnswer: null, roomCode: code, socketId: socket.id
      };
      room.players.set(user.id, player);
      socket.join(code);
      socket.data.roomCode = code;
      broadcast(room);
      if (settings.mode === 'solo') startMatch(room);
    });

    socket.on('room:join', payload => {
      const code = String((payload && payload.code) || '').replace(/\D/g, '').slice(0, 6);
      if (rateLimited(`sockjoin:${user.id}`, 20, 60000)) return fail(socket, 'Terlalu banyak percobaan. Tunggu sebentar.');
      const room = rooms.get(code);
      if (!room) return fail(socket, 'Room tidak ditemukan. Cek lagi kodenya.');
      const existing = room.players.get(user.id);
      if (!existing && room.players.size >= roomCapacity(room)) return fail(socket, 'Room sudah penuh (maks 8 pemain).');
      if (existing) {
        existing.connected = true;
        existing.socketId = socket.id;
      } else {
        const nickname = uniqueNickname(room, user.nickname, user.id);
        room.players.set(user.id, {
          id: user.id, nickname, avatar: user.avatar, ready: false, connected: true,
          joinedAt: now(), waiting: room.phase !== 'LOBBY' && room.phase !== 'MATCH_FINISHED',
          score: 0, streak: 0, correctCount: 0, totalCorrectMs: 0, currentAnswer: null,
          roomCode: code, socketId: socket.id
        });
        if (nickname !== user.nickname) socket.emit('game:notice', { message: `Nickname "${user.nickname}" sudah dipakai, kamu masuk sebagai "${nickname}".` });
      }
      socket.join(code);
      socket.data.roomCode = code;
      broadcast(room);
      sendResumeState(socket, room);
    });

    socket.on('session:resume', payload => {
      const code = String((payload && payload.code) || '').replace(/\D/g, '').slice(0, 6);
      const room = rooms.get(code);
      if (!room || !room.players.has(user.id)) return fail(socket, 'Room sudah tidak tersedia.');
      const p = room.players.get(user.id);
      p.connected = true;
      p.socketId = socket.id;
      socket.join(code);
      socket.data.roomCode = code;
      broadcast(room);
      sendResumeState(socket, room);
      socket.emit('session:resumed', { code, serverNow: now() });
    });

    function sendResumeState(sock, room) {
      sock.emit('room:state', roomState(room));
      if (room.phase === 'QUESTION_OPEN' && room.match) {
        const q = room.match.questions[room.match.roundIndex];
        sock.emit('question:open', {
          matchId: room.match.id, roundIndex: room.match.roundIndex, totalRounds: room.match.questions.length,
          questionText: q.text, options: q.options, categoryId: q.categoryId, difficulty: q.difficulty,
          deadlineAt: room.match.deadlineAt, serverNow: now(), limitMs: room.settings.timerSeconds * 1000,
          resumed: true, myOptionId: room.match.answers.get(user.id)?.optionId || null
        });
      }
    }

    socket.on('room:update_settings', payload => {
      const room = rooms.get(socket.data.roomCode);
      if (!room) return fail(socket, 'Room tidak ditemukan.');
      if (room.hostId !== user.id) return fail(socket, 'Hanya host yang bisa mengubah pengaturan.');
      if (room.phase !== 'LOBBY' && room.phase !== 'MATCH_FINISHED') return fail(socket, 'Pengaturan hanya bisa diubah di lobby.');
      const { settings, error } = validateSettings(payload && payload.settings, db);
      if (error) return fail(socket, error);
      room.settings = settings;
      for (const p of room.players.values()) p.ready = p.id === room.hostId;
      if (room.phase === 'MATCH_FINISHED') setPhase(room, 'LOBBY');
      broadcast(room);
    });

    socket.on('room:ready', payload => {
      const room = rooms.get(socket.data.roomCode);
      if (!room) return fail(socket, 'Room tidak ditemukan.');
      const p = room.players.get(user.id);
      if (!p) return;
      p.ready = Boolean(payload && payload.ready);
      broadcast(room);
    });

    socket.on('room:kick', payload => {
      const room = rooms.get(socket.data.roomCode);
      if (!room || room.hostId !== user.id) return fail(socket, 'Hanya host yang bisa mengeluarkan pemain.');
      if (room.phase !== 'LOBBY') return fail(socket, 'Kick hanya bisa di lobby.');
      const target = room.players.get(payload && payload.playerId);
      if (!target || target.id === user.id) return;
      io.to(target.socketId).emit('game:error', { message: 'Kamu dikeluarkan host dari room.' });
      io.sockets.sockets.get(target.socketId)?.leave(room.code);
      target.connected = false;
      removePlayer(room, target, { immediate: true });
    });

    socket.on('match:start', () => {
      const room = rooms.get(socket.data.roomCode);
      if (!room) return fail(socket, 'Room tidak ditemukan.');
      if (room.hostId !== user.id) return fail(socket, 'Hanya host yang bisa memulai.');
      if (room.phase !== 'LOBBY' && room.phase !== 'MATCH_FINISHED') return fail(socket, 'Pertandingan sudah berjalan.');
      if (room.phase === 'MATCH_FINISHED') setPhase(room, 'LOBBY');
      const players = [...room.players.values()].filter(p => p.connected);
      const minPlayers = room.settings.mode === 'solo' ? 1 : 2;
      if (players.length < minPlayers) return fail(socket, `Butuh minimal ${minPlayers} pemain untuk mulai.`);
      const notReady = players.filter(p => p.id !== room.hostId && !p.ready);
      if (notReady.length) return fail(socket, `Masih ada pemain belum Ready: ${notReady.map(p => p.nickname).join(', ')}.`);
      let result;
      try { result = startMatch(room); } catch (e) { return fail(socket, 'Gagal memulai pertandingan. Coba lagi.'); }
      if (result.error) return fail(socket, result.error);
    });

    socket.on('match:rematch', () => {
      const room = rooms.get(socket.data.roomCode);
      if (!room) return fail(socket, 'Room tidak ditemukan.');
      if (room.phase !== 'MATCH_FINISHED') return fail(socket, 'Rematch hanya setelah pertandingan selesai.');
      setPhase(room, 'LOBBY');
      for (const p of room.players.values()) { p.ready = p.id === room.hostId; p.score = 0; p.streak = 0; }
      broadcast(room);
    });

    socket.on('answer:submit', payload => {
      const room = rooms.get(socket.data.roomCode);
      if (!room || !room.match) return fail(socket, 'Tidak ada ronde aktif.');
      if (rateLimited(`answer:${user.id}`, 30, 10000)) return fail(socket, 'Terlalu banyak jawaban dikirim.');
      const p = room.players.get(user.id);
      if (!p || p.waiting) return fail(socket, 'Kamu tidak ikut ronde ini.');
      if (room.phase !== 'QUESTION_OPEN') return fail(socket, 'Ronde sudah ditutup.');
      const requestId = String((payload && payload.requestId) || '');
      if (requestId && room.match.requestIds.has(requestId)) {
        return socket.emit('answer:ack', { roundIndex: room.match.roundIndex, accepted: true, duplicate: true });
      }
      if (payload.roundIndex !== room.match.roundIndex) return fail(socket, 'Ronde tidak cocok.');
      if (room.match.answers.has(user.id)) return fail(socket, 'Jawabanmu sudah terkunci.');
      const t = now();
      if (t > room.match.deadlineAt) return fail(socket, 'Waktu habis. Jawaban tidak diterima.');
      const q = room.match.questions[room.match.roundIndex];
      if (!q.options.some(o => o.id === payload.optionId)) return fail(socket, 'Pilihan tidak valid.');
      if (requestId) room.match.requestIds.add(requestId);
      const elapsedMs = Math.max(0, t - room.match.openAt);
      room.match.answers.set(user.id, { optionId: payload.optionId, elapsedMs });
      p.currentAnswer = payload.optionId;
      socket.emit('answer:ack', { roundIndex: room.match.roundIndex, accepted: true });
      broadcast(room);
      maybeReveal(room);
    });

    socket.on('room:leave', () => {
      const room = rooms.get(socket.data.roomCode);
      if (!room) return;
      const p = room.players.get(user.id);
      socket.leave(room.code);
      socket.data.roomCode = null;
      if (p) { p.connected = false; removePlayer(room, p, { immediate: true }); }
    });

    socket.on('disconnect', () => {
      const room = rooms.get(socket.data.roomCode);
      if (!room) return;
      const p = room.players.get(user.id);
      if (!p || p.socketId !== socket.id) return;
      p.connected = false;
      broadcast(room);
      removePlayer(room, p);
      checkAbandoned(room);
    });
  });

  return { app, server, io, db, rooms, seedReport };
}

module.exports = { createApp, AVATARS, QUESTION_COUNTS, TIMERS, cleanNickname, validateSettings };
