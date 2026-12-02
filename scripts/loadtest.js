'use strict';
/**
 * Load test: N rooms × M players play a short match against a running server.
 * Usage: BASE=http://127.0.0.1:3100 ROOMS=10 PLAYERS=8 node scripts/loadtest.js
 */
const { io } = require('socket.io-client');

const BASE = process.env.BASE || 'http://127.0.0.1:3100';
const ROOMS = Number(process.env.ROOMS || 10);
const PLAYERS = Number(process.env.PLAYERS || 8);

function waitEvent(socket, event, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout ${event}`)), timeoutMs);
    socket.once(event, data => { clearTimeout(timer); resolve(data); });
  });
}

async function guest(nickname) {
  const res = await fetch(`${BASE}/api/auth/guest`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname, avatar: '🦊' })
  });
  if (!res.ok) throw new Error(`guest gagal: ${res.status}`);
  return res.json();
}

function connect(token) {
  const socket = io(BASE, { auth: { token }, transports: ['websocket'] });
  return new Promise((resolve, reject) => {
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
}

async function runRoom(r) {
  const started = Date.now();
  const members = [];
  for (let i = 0; i < PLAYERS; i += 1) {
    const g = await guest(`R${r}P${i}`);
    const socket = await connect(g.token);
    members.push({ g, socket });
    socket.on('question:open', q => {
      socket.emit('answer:submit', { matchId: q.matchId, roundIndex: q.roundIndex, optionId: q.options[0].id, requestId: `${g.user.id}-${q.roundIndex}` });
    });
  }
  const host = members[0];
  const roomP = waitEvent(host.socket, 'room:state');
  host.socket.emit('room:create', { settings: { mode: 'party', categoryId: 'all', difficulty: 'all', questionCount: 5, timerSeconds: 10 } });
  const room = await roomP;
  for (const m of members.slice(1)) {
    m.socket.emit('room:join', { code: room.code });
  }
  await new Promise(resolve => {
    const check = s => { if (s.players.length === PLAYERS) { host.socket.off('room:state', check); resolve(); } };
    host.socket.on('room:state', check);
  });
  for (const m of members.slice(1)) m.socket.emit('room:ready', { ready: true });
  await new Promise(resolve => {
    const check = s => { if (s.players.every(p => p.ready)) { host.socket.off('room:state', check); resolve(); } };
    host.socket.on('room:state', check);
  });
  const finishedP = waitEvent(host.socket, 'match:finished', 90000);
  host.socket.emit('match:start');
  const finished = await finishedP;
  for (const m of members) m.socket.disconnect();
  return { room: r, ms: Date.now() - started, players: finished.standings.length };
}

(async () => {
  const t0 = Date.now();
  const results = await Promise.allSettled(Array.from({ length: ROOMS }, (_, r) => runRoom(r)));
  const ok = results.filter(r => r.status === 'fulfilled').map(r => r.value);
  const failed = results.filter(r => r.status === 'rejected').map(r => String(r.reason && r.reason.message || r.reason));
  console.log(JSON.stringify({ rooms: ROOMS, playersPerRoom: PLAYERS, ok: ok.length, failed, totalMs: Date.now() - t0, perRoom: ok }, null, 2));
  process.exit(failed.length ? 1 : 0);
})();
