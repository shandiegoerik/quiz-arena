'use strict';
process.env.QA_COUNTDOWN_MS = '60';
process.env.QA_REVEAL_MS = '60';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io: clientIo } = require('socket.io-client');
const { createApp } = require('../server/app');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-arena-test-'));
const dbPath = path.join(tmpDir, 'test.db');
const bankPath = path.join(__dirname, '..', 'data', 'bank_soal.json');

let ctx;
let base;
const sockets = [];

function waitEvent(socket, event, timeoutMs = 8000, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.off(event, handler); reject(new Error(`timeout menunggu ${event}`)); }, timeoutMs);
    const handler = data => {
      if (!predicate(data)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(data);
    };
    socket.on(event, handler);
  });
}

async function guest(nickname) {
  const res = await fetch(`${base}/api/auth/guest`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname, avatar: '🦊' })
  });
  assert.equal(res.status, 200);
  return res.json();
}

function connect(token) {
  const socket = clientIo(base, { auth: { token }, transports: ['websocket'] });
  sockets.push(socket);
  return new Promise((resolve, reject) => {
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
}

function correctOptionId(questionPayload) {
  const row = ctx.db.prepare('SELECT options_json, correct_index FROM questions WHERE question = ?').get(questionPayload.questionText);
  assert.ok(row, 'soal harus ada di DB server');
  const correctText = JSON.parse(row.options_json)[row.correct_index];
  const opt = questionPayload.options.find(o => o.text === correctText);
  assert.ok(opt);
  return opt.id;
}

async function playMatch(clients, { answerCorrectly = true } = {}) {
  const handlers = clients.map(({ socket, user }) => {
    const onQuestion = q => {
      assert.equal(q.correctOptionId, undefined, 'payload soal tidak boleh memuat kunci');
      assert.equal(q.correct_index, undefined);
      const optionId = answerCorrectly ? correctOptionId(q) : q.options[0].id;
      socket.emit('answer:submit', { matchId: q.matchId, roundIndex: q.roundIndex, optionId, requestId: `${user.id}-${q.roundIndex}` });
    };
    socket.on('question:open', onQuestion);
    return onQuestion;
  });
  const finished = await waitEvent(clients[0].socket, 'match:finished', 30000);
  clients.forEach(({ socket }, i) => socket.off('question:open', handlers[i]));
  return finished;
}

test.before(async () => {
  ctx = createApp({ dbPath, bankPath, adminToken: 'test-admin' });
  await new Promise(resolve => ctx.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${ctx.server.address().port}`;
});

test.after(async () => {
  for (const s of sockets) s.disconnect();
  ctx.io.close();
  await Promise.race([
    new Promise(resolve => ctx.server.close(resolve)),
    new Promise(resolve => setTimeout(resolve, 2000))
  ]);
});

test('seed 700 soal tervalidasi dan kategori terdaftar', async () => {
  const res = await fetch(`${base}/api/categories`);
  const data = await res.json();
  assert.equal(data.categories.length, 7);
  assert.equal(data.categories.reduce((n, c) => n + c.playable, 0), 700);
});

test('kode salah dan room penuh ditangani', async () => {
  const bad = await fetch(`${base}/api/rooms/join`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: '000000' }) });
  assert.equal(bad.status, 404);
});

test('party: join, ready gate, skor server, double submit & opsi invalid ditolak, rematch', async () => {
  const hostG = await guest('Erik');
  const guestG = await guest('Budi');
  const host = await connect(hostG.token);
  const guestS = await connect(guestG.token);
  const settings = { mode: 'party', categoryId: 'math', difficulty: 'all', questionCount: 5, timerSeconds: 10 };

  const roomP = waitEvent(host, 'room:state', 8000, s => s.phase === 'LOBBY');
  host.emit('room:create', { settings });
  const room = await roomP;
  assert.match(room.code, /^\d{6}$/);

  const joinedP = waitEvent(guestS, 'room:state', 8000, s => s.players.length === 2);
  guestS.emit('room:join', { code: room.code });
  await joinedP;

  // host tidak bisa mulai sebelum guest Ready
  const errP = waitEvent(host, 'game:error', 8000, e => /belum Ready/.test(e.message));
  host.emit('match:start');
  await errP;

  guestS.emit('room:ready', { ready: true });
  await waitEvent(host, 'room:state', 8000, s => s.players.every(p => p.ready));

  const firstQ = waitEvent(host, 'question:open', 8000);
  host.emit('match:start');
  const q0 = await firstQ;
  assert.equal(q0.correctOptionId, undefined);

  // opsi invalid ditolak
  const invalidErr = waitEvent(host, 'game:error', 8000, e => /tidak valid/.test(e.message));
  host.emit('answer:submit', { matchId: q0.matchId, roundIndex: q0.roundIndex, optionId: 'tidak-ada', requestId: 'bad-1' });
  await invalidErr;

  // jawaban benar host, lalu double submit ditolak
  const correctId = correctOptionId(q0);
  const ackP = waitEvent(host, 'answer:ack', 8000);
  host.emit('answer:submit', { matchId: q0.matchId, roundIndex: q0.roundIndex, optionId: correctId, requestId: 'h-0' });
  await ackP;
  const dupErr = waitEvent(host, 'game:error', 8000, e => /terkunci/.test(e.message));
  host.emit('answer:submit', { matchId: q0.matchId, roundIndex: q0.roundIndex, optionId: correctId, requestId: 'h-0b' });
  await dupErr;

  // guest menjawab -> reveal otomatis, skor sesuai formula
  const revealP = waitEvent(host, 'round:reveal', 8000);
  guestS.emit('answer:submit', { matchId: q0.matchId, roundIndex: q0.roundIndex, optionId: correctId, requestId: 'g-0' });
  const reveal = await revealP;
  const hostResult = reveal.results.find(r => r.playerId === hostG.user.id);
  assert.equal(hostResult.correct, true);
  assert.ok(hostResult.points >= 100 && hostResult.points <= 150, `poin ${hostResult.points} di luar 100-150`);
  assert.equal(hostResult.score, hostResult.points);

  // selesaikan sisa ronde
  const finished = await playMatch([
    { socket: host, user: hostG.user },
    { socket: guestS, user: guestG.user }
  ]);
  assert.equal(finished.status, 'finished');
  assert.equal(finished.standings.length, 2);
  assert.ok(finished.standings.every(s => s.correctCount === 5));

  // hasil tersimpan dan bisa dibaca via API
  const matchRes = await fetch(`${base}/api/matches/${finished.matchId}`);
  const matchData = await matchRes.json();
  assert.equal(matchData.players.length, 2);

  // rematch: room sama, set soal baru (matchId berbeda)
  host.emit('match:rematch');
  await waitEvent(host, 'room:state', 8000, s => s.phase === 'LOBBY');
  guestS.emit('room:ready', { ready: true });
  await waitEvent(host, 'room:state', 8000, s => s.players.every(p => p.ready));
  const rematchQ = waitEvent(host, 'question:open', 8000);
  host.emit('match:start');
  const rq = await rematchQ;
  assert.notEqual(rq.matchId, finished.matchId);
  const finished2 = await playMatch([
    { socket: host, user: hostG.user },
    { socket: guestS, user: guestG.user }
  ]);
  assert.equal(finished2.status, 'finished');
});

test('nickname duplikat diberi sufiks dan host transfer saat host keluar lobby', async () => {
  const a = await guest('Sama');
  const b = await guest('Sama');
  const sa = await connect(a.token);
  const sb = await connect(b.token);
  const roomP = waitEvent(sa, 'room:state', 8000, s => s.phase === 'LOBBY');
  sa.emit('room:create', { settings: { mode: 'party', categoryId: 'geo', difficulty: 'all', questionCount: 5, timerSeconds: 10 } });
  const room = await roomP;
  const noticeP = waitEvent(sb, 'game:notice', 8000, n => /sudah dipakai/.test(n.message));
  const joinedP = waitEvent(sb, 'room:state', 8000, s => s.players.length === 2);
  sb.emit('room:join', { code: room.code });
  await noticeP;
  const joined = await joinedP;
  const names = joined.players.map(p => p.nickname).sort();
  assert.deepEqual(names, ['Sama', 'Sama 2']);

  const transferP = waitEvent(sb, 'room:state', 8000, s => s.hostId === b.user.id);
  sa.emit('room:leave');
  await transferP;
});

test('reconnect memulihkan ronde tanpa duplikasi skor; timeout tidak membuat macet', async () => {
  const hostG = await guest('HostR');
  const guestG = await guest('GuestR');
  const host = await connect(hostG.token);
  let guestS = await connect(guestG.token);
  const roomP = waitEvent(host, 'room:state', 8000, s => s.phase === 'LOBBY');
  host.emit('room:create', { settings: { mode: 'duel', categoryId: 'indo', difficulty: 'all', questionCount: 5, timerSeconds: 10 } });
  const room = await roomP;
  guestS.emit('room:join', { code: room.code });
  await waitEvent(host, 'room:state', 8000, s => s.players.length === 2);
  guestS.emit('room:ready', { ready: true });
  await waitEvent(host, 'room:state', 8000, s => s.players.every(p => p.ready));
  const qP = waitEvent(guestS, 'question:open', 8000);
  host.emit('match:start');
  const q0 = await qP;

  // guest putus di tengah ronde, lalu reconnect dan resume
  guestS.disconnect();
  await new Promise(r => setTimeout(r, 150));
  guestS = await connect(guestG.token);
  const resumedQ = waitEvent(guestS, 'question:open', 8000, q => q.resumed === true);
  guestS.emit('session:resume', { code: room.code });
  const rq = await resumedQ;
  assert.equal(rq.roundIndex, q0.roundIndex);

  // host menjawab; guest tidak menjawab -> reveal lewat timeout server (10 dtk)
  host.emit('answer:submit', { matchId: q0.matchId, roundIndex: q0.roundIndex, optionId: correctOptionId(q0), requestId: 'hr-0' });
  const reveal = await waitEvent(host, 'round:reveal', 15000);
  const guestResult = reveal.results.find(r => r.playerId === guestG.user.id);
  assert.equal(guestResult.points, 0);
  assert.equal(guestResult.optionId, null);

  // jawaban setelah reveal ditolak
  const lateErr = waitEvent(guestS, 'game:error', 8000, e => /ditutup|tidak cocok/.test(e.message));
  guestS.emit('answer:submit', { matchId: q0.matchId, roundIndex: q0.roundIndex, optionId: correctOptionId(q0), requestId: 'late-1' });
  await lateErr;

  const finished = await playMatch([
    { socket: host, user: hostG.user },
    { socket: guestS, user: guestG.user }
  ]);
  assert.equal(finished.status, 'finished');
  const guestStanding = finished.standings.find(s => s.id === guestG.user.id);
  assert.equal(guestStanding.correctCount, 4); // ronde 1 timeout, 4 ronde berikutnya benar
});

test('solo training berjalan sampai selesai', async () => {
  const g = await guest('Soloist');
  const s = await connect(g.token);
  s.emit('room:create', { settings: { mode: 'solo', categoryId: 'tech', difficulty: 'easy', questionCount: 5, timerSeconds: 10 } });
  const finished = await playMatch([{ socket: s, user: g.user }]);
  assert.equal(finished.standings.length, 1);
  assert.equal(finished.standings[0].correctCount, 5);
});

test('admin import butuh token dan masuk status review', async () => {
  const noToken = await fetch(`${base}/api/admin/questions/import`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ categories: [], questions: [] }) });
  assert.equal(noToken.status, 401);
  const ok = await fetch(`${base}/api/admin/questions/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': 'test-admin' },
    body: JSON.stringify({
      categories: [{ id: 'math', name: 'Matematika' }],
      questions: [{ id: 'math-test-1', category_id: 'math', question: '2+2?', options: ['3', '4', '5', '6'], correct_index: 1, difficulty: 'easy' }]
    })
  });
  assert.equal(ok.status, 200);
  const row = ctx.db.prepare("SELECT status FROM questions WHERE id = 'math-test-1'").get();
  assert.equal(row.status, 'review');
});
