'use strict';
/* Quiz Arena client — renders server state, sends inputs only (plan §11). */
const $ = id => document.getElementById(id);
const SCREENS = ['Splash', 'Onboarding', 'Home', 'Create', 'Join', 'Lobby', 'Game', 'Result'];
const DIFF_LABEL = { all: 'Campuran', easy: 'Mudah', medium: 'Sedang', hard: 'Sulit' };
const MODE_LABEL = { party: 'Party Classic', duel: 'Duel', solo: 'Solo Training' };

const state = {
  user: null, token: null, socket: null,
  categories: [], avatars: [], selectedAvatar: null,
  room: null, myAnswer: null, currentQuestion: null,
  clockOffset: 0, timerRaf: null, reveal: null,
  muted: localStorage.getItem('qa_muted') === '1',
  reducedMotion: localStorage.getItem('qa_reduced') === '1'
};

function showScreen(name) {
  for (const s of SCREENS) $('screen' + s).hidden = s !== name;
  window.scrollTo({ top: 0 });
}

let toastTimer = null;
function toast(message) {
  const el = $('toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 4500);
}

function beep(freq, ms = 120, type = 'sine') {
  if (state.muted) return;
  try {
    const ctx = beep.ctx || (beep.ctx = new (window.AudioContext || window.webkitAudioContext)());
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type; osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + ms / 1000);
    osc.connect(gain).connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + ms / 1000);
  } catch (e) { /* audio optional */ }
}

async function api(path, options = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Terjadi kesalahan. Coba lagi.');
  return data;
}

function saveSession() {
  localStorage.setItem('qa_session', JSON.stringify({ user: state.user, token: state.token }));
}
function loadSession() {
  try { return JSON.parse(localStorage.getItem('qa_session')); } catch (e) { return null; }
}

function connectSocket() {
  if (state.socket) state.socket.disconnect();
  const BASE_PATH = location.pathname.startsWith('/quiz-arena') ? '/quiz-arena' : '';
  const socket = io({ auth: { token: state.token }, path: `${BASE_PATH}/socket.io`, reconnectionAttempts: Infinity, reconnectionDelay: 800 });
  state.socket = socket;
  socket.on('connect', () => {
    $('connBanner').hidden = true;
    const savedRoom = localStorage.getItem('qa_room');
    if (savedRoom) socket.emit('session:resume', { code: savedRoom });
  });
  socket.on('disconnect', () => { $('connBanner').hidden = false; });
  socket.on('connect_error', err => {
    $('connBanner').hidden = false;
    if (/Sesi tidak valid/.test(err.message)) {
      localStorage.removeItem('qa_session');
      localStorage.removeItem('qa_room');
      state.user = null; state.token = null;
      showScreen('Onboarding');
      toast('Sesi berakhir. Masuk lagi sebagai guest.');
    }
  });
  socket.on('game:error', ({ message }) => toast(message));
  socket.on('game:notice', ({ message }) => toast(message));
  socket.on('room:state', room => {
    state.room = room;
    state.clockOffset = room.serverNow - Date.now();
    localStorage.setItem('qa_room', room.code);
    renderRoom();
  });
  socket.on('match:countdown', ({ startsAt, serverNow }) => {
    state.clockOffset = serverNow - Date.now();
    showScreen('Game');
    $('revealPanel').hidden = true;
    $('questionCard').hidden = true;
    const overlay = $('countdownOverlay');
    overlay.hidden = false;
    const tick = () => {
      const remain = startsAt - (Date.now() + state.clockOffset);
      const n = Math.max(1, Math.ceil(remain / 1000));
      $('countdownNum').textContent = remain > 0 ? n : 'GO!';
      if (remain > 0) setTimeout(tick, 120);
      else setTimeout(() => { overlay.hidden = true; }, 350);
    };
    beep(440, 90); tick();
  });
  socket.on('question:open', q => {
    state.currentQuestion = q;
    state.myAnswer = q.myOptionId || null;
    state.clockOffset = q.serverNow - Date.now();
    renderQuestion(q);
  });
  socket.on('answer:ack', () => {
    $('answerStatus').textContent = 'Jawaban terkunci. Menunggu pemain lain…';
    beep(660, 80);
  });
  socket.on('round:reveal', data => renderReveal(data));
  socket.on('match:finished', data => renderResult(data));
  socket.on('session:resumed', () => { $('connBanner').hidden = true; });
}

function me() {
  return state.room?.players.find(p => p.id === state.user?.id);
}
function isHost() {
  return state.room && state.user && state.room.hostId === state.user.id;
}

function renderRoom() {
  const room = state.room;
  if (!room) return;
  if (room.phase === 'LOBBY' || room.phase === 'MATCH_FINISHED') {
    if (room.phase === 'LOBBY') showScreen('Lobby');
    renderLobby(room);
  } else {
    showScreen('Game');
    renderHud(room);
  }
}

function settingsText(s) {
  const cat = s.categoryId === 'all' ? 'Semua Kategori' : (state.categories.find(c => c.id === s.categoryId)?.name || s.categoryId);
  return `${MODE_LABEL[s.mode]} • ${cat} • ${DIFF_LABEL[s.difficulty]} • ${s.questionCount} soal • ${s.timerSeconds} dtk/soal`;
}

function renderLobby(room) {
  $('lobbyCode').textContent = room.code;
  const link = `${location.origin}${location.pathname}?room=${room.code}`;
  $('btnWhatsApp').href = `https://wa.me/?text=${encodeURIComponent(`Main Quiz Arena bareng yuk! Join room ${room.code}: ${link}`)}`;
  $('lobbySettings').textContent = settingsText(room.settings);
  $('lobbyCount').textContent = `(${room.players.length}/${room.capacity})`;
  const slots = $('playerSlots');
  slots.innerHTML = '';
  const host = isHost();
  for (const p of room.players) {
    const div = document.createElement('div');
    div.className = 'slot' + (p.connected ? '' : ' offline');
    const crown = p.isHost ? '<span class="crown" title="Host">👑</span>' : '';
    const status = p.waiting
      ? '<span class="slot-status ready-no">Menunggu rematch</span>'
      : p.ready
        ? '<span class="slot-status ready-yes">✓ Siap</span>'
        : '<span class="slot-status ready-no">Belum siap</span>';
    div.innerHTML = `${crown}<span class="slot-avatar"></span><span class="slot-name"></span>${status}`;
    div.querySelector('.slot-avatar').textContent = p.avatar;
    div.querySelector('.slot-name').textContent = p.nickname + (p.id === state.user.id ? ' (kamu)' : '');
    if (host && p.id !== state.user.id) {
      const kick = document.createElement('button');
      kick.className = 'kick-btn';
      kick.textContent = 'Keluarkan';
      kick.addEventListener('click', () => state.socket.emit('room:kick', { playerId: p.id }));
      div.appendChild(kick);
    }
    slots.appendChild(div);
  }
  for (let i = room.players.length; i < room.capacity; i += 1) {
    const div = document.createElement('div');
    div.className = 'slot empty';
    div.textContent = 'Slot kosong';
    slots.appendChild(div);
  }
  $('hostControls').hidden = !host;
  const myPlayer = me();
  $('btnReady').hidden = host;
  if (!host && myPlayer) $('btnReady').textContent = myPlayer.ready ? 'Batal Siap' : 'Siap!';
  if (host) syncSettingsForm('2', room.settings);
  const connected = room.players.filter(p => p.connected);
  const notReady = connected.filter(p => p.id !== room.hostId && !p.ready);
  $('btnStartMatch').disabled = connected.length < 2 || notReady.length > 0;
  $('lobbyHint').textContent = connected.length < 2
    ? 'Bagikan link/kode ke teman untuk mulai (minimal 2 pemain).'
    : notReady.length
      ? `Menunggu Ready dari: ${notReady.map(p => p.nickname).join(', ')}`
      : host ? 'Semua siap. Gas!' : 'Semua siap. Menunggu host memulai…';
}

function renderHud(room) {
  const myPlayer = me();
  $('hudScore').textContent = myPlayer ? myPlayer.score : 0;
  const chips = $('opponentChips');
  chips.innerHTML = '';
  for (const p of room.players) {
    const chip = document.createElement('span');
    chip.className = 'chip' + (p.answered ? ' answered' : '');
    chip.innerHTML = `<span></span><span></span><span class="chip-score"></span>`;
    chip.children[0].textContent = p.avatar;
    chip.children[1].textContent = p.nickname;
    chip.children[2].textContent = p.score;
    chips.appendChild(chip);
  }
}

function renderQuestion(q) {
  showScreen('Game');
  $('countdownOverlay').hidden = true;
  $('revealPanel').hidden = true;
  $('questionCard').hidden = false;
  $('hudRound').textContent = `${q.roundIndex + 1}/${q.totalRounds}`;
  const cat = state.categories.find(c => c.id === q.categoryId);
  $('questionMeta').textContent = `${cat ? cat.name : q.categoryId} • ${DIFF_LABEL[q.difficulty] || q.difficulty}`;
  $('questionText').textContent = q.questionText;
  $('answerStatus').textContent = state.myAnswer ? 'Jawaban terkunci. Menunggu pemain lain…' : 'Pilih jawaban tercepatmu!';
  const grid = $('optionsGrid');
  grid.innerHTML = '';
  q.options.forEach((opt, i) => {
    const btn = document.createElement('button');
    btn.className = 'option-btn' + (state.myAnswer === opt.id ? ' picked' : '');
    btn.disabled = Boolean(state.myAnswer);
    btn.innerHTML = `<span class="opt-letter">${'ABCD'[i]}</span><span></span>`;
    btn.querySelector('span:last-child').textContent = opt.text;
    btn.addEventListener('click', () => submitAnswer(opt.id, btn));
    grid.appendChild(btn);
  });
  if (state.room) renderHud(state.room);
  startTimer(q);
}

function submitAnswer(optionId, btn) {
  if (state.myAnswer || !state.currentQuestion) return;
  state.myAnswer = optionId;
  document.querySelectorAll('.option-btn').forEach(b => { b.disabled = true; });
  btn.classList.add('picked');
  $('answerStatus').textContent = 'Mengirim jawaban…';
  state.socket.emit('answer:submit', {
    matchId: state.currentQuestion.matchId,
    roundIndex: state.currentQuestion.roundIndex,
    optionId,
    requestId: `${state.user.id}-${state.currentQuestion.roundIndex}-${Date.now()}`
  });
}

function startTimer(q) {
  cancelAnimationFrame(state.timerRaf);
  const fill = $('timerFill');
  const num = $('hudTimer');
  const tick = () => {
    const remain = q.deadlineAt - (Date.now() + state.clockOffset);
    const pct = Math.max(0, Math.min(100, (remain / q.limitMs) * 100));
    fill.style.width = pct + '%';
    fill.classList.toggle('danger', remain < 4000);
    num.textContent = Math.max(0, Math.ceil(remain / 1000));
    if (remain > 0) state.timerRaf = requestAnimationFrame(tick);
  };
  tick();
}

function renderReveal(data) {
  cancelAnimationFrame(state.timerRaf);
  const mine = data.results.find(r => r.playerId === state.user.id);
  document.querySelectorAll('.option-btn').forEach((btn, i) => {
    const opt = state.currentQuestion.options[i];
    btn.disabled = true;
    if (opt.id === data.correctOptionId) btn.classList.add('correct');
    else if (mine && mine.optionId === opt.id) btn.classList.add('wrong');
  });
  const panel = $('revealPanel');
  panel.hidden = false;
  if (!mine || mine.optionId === null) {
    $('revealTitle').textContent = '⏰ Waktu habis!';
    $('revealDetail').textContent = 'Kamu tidak menjawab ronde ini. +0 poin.';
    beep(220, 160, 'sawtooth');
  } else if (mine.correct) {
    $('revealTitle').textContent = '✅ Benar!';
    $('revealDetail').textContent = `+${mine.points} poin (dasar ${mine.base} + kecepatan ${mine.speed}${mine.combo ? ` + combo ${mine.combo}` : ''}) • streak ${mine.streak}`;
    beep(880, 140);
  } else {
    $('revealTitle').textContent = '❌ Salah';
    $('revealDetail').textContent = 'Belum tepat. +0 poin, streak reset.';
    beep(220, 160, 'sawtooth');
  }
  if (data.explanation) $('revealDetail').textContent += ` ${data.explanation}`;
  renderStandings($('revealStandings'), data.standings, data.results);
  if (state.room) renderHud(state.room);
}

function renderStandings(container, standings, results) {
  container.innerHTML = '';
  for (const s of standings) {
    const row = document.createElement('div');
    row.className = 'standing-row' + (s.id === state.user.id ? ' me' : '');
    const delta = results ? results.find(r => r.playerId === s.id) : null;
    row.innerHTML = `<span class="rank"></span><span class="who"></span>${delta && delta.points ? `<span class="delta">+${delta.points}</span>` : ''}<span class="pts"></span>`;
    row.querySelector('.rank').textContent = `#${s.rank}`;
    row.querySelector('.who').textContent = `${s.avatar} ${s.nickname}`;
    row.querySelector('.pts').textContent = s.score;
    container.appendChild(row);
  }
}

function renderResult(data) {
  showScreen('Result');
  const top = data.standings.slice(0, 3);
  const order = [top[1], top[0], top[2]].filter(Boolean);
  const podium = $('podium');
  podium.innerHTML = '';
  for (const s of order) {
    const col = document.createElement('div');
    col.className = `podium-col p${s.rank}`;
    col.innerHTML = `<span class="p-avatar"></span><span class="p-name"></span><span class="p-score"></span><div class="podium-block">${s.rank}</div>`;
    col.querySelector('.p-avatar').textContent = s.avatar;
    col.querySelector('.p-name').textContent = s.nickname;
    col.querySelector('.p-score').textContent = s.score;
    podium.appendChild(col);
  }
  renderStandings($('resultStandings'), data.standings, null);
  const mine = data.standings.find(s => s.id === state.user.id);
  if (mine && mine.rank === 1) { beep(1046, 200); setTimeout(() => beep(1318, 240), 160); }
  $('btnRematch').textContent = isHost() ? 'Rematch (room sama)' : 'Siap Rematch';
}

function fillSelects() {
  const catOptions = [`<option value="all">Semua Kategori (campuran)</option>`]
    .concat(state.categories.map(c => `<option value="${c.id}">${c.name} (${c.playable} soal)</option>`)).join('');
  $('selCategory').innerHTML = catOptions;
  $('selCategory2').innerHTML = catOptions;
  const counts = [5, 10, 20, 30].map(n => `<option value="${n}"${n === 10 ? ' selected' : ''}>${n} soal</option>`).join('');
  $('selCount').innerHTML = counts;
  $('selCount2').innerHTML = counts;
  const timers = [10, 15, 20, 30].map(n => `<option value="${n}"${n === 15 ? ' selected' : ''}>${n} detik</option>`).join('');
  $('selTimer').innerHTML = timers;
  $('selTimer2').innerHTML = timers;
  const grid = $('categoryGrid');
  grid.innerHTML = '';
  for (const c of state.categories) {
    const btn = document.createElement('button');
    btn.className = 'category-card';
    btn.setAttribute('aria-pressed', 'false');
    btn.innerHTML = `<span class="cat-name"></span><span class="cat-count">${c.playable} soal</span>`;
    btn.querySelector('.cat-name').textContent = c.name;
    btn.addEventListener('click', () => {
      $('selCategory').value = c.id;
      showScreen('Create');
    });
    grid.appendChild(btn);
  }
}

function readSettings(suffix) {
  return {
    mode: $('selMode' + suffix).value,
    categoryId: $('selCategory' + suffix).value,
    difficulty: $('selDifficulty' + suffix).value,
    questionCount: Number($('selCount' + suffix).value),
    timerSeconds: Number($('selTimer' + suffix).value)
  };
}
function syncSettingsForm(suffix, s) {
  $('selMode' + suffix).value = s.mode === 'solo' ? 'party' : s.mode;
  $('selCategory' + suffix).value = s.categoryId;
  $('selDifficulty' + suffix).value = s.difficulty;
  $('selCount' + suffix).value = String(s.questionCount);
  $('selTimer' + suffix).value = String(s.timerSeconds);
}

function renderAvatars() {
  const grid = $('avatarGrid');
  grid.innerHTML = '';
  for (const a of state.avatars) {
    const btn = document.createElement('button');
    btn.className = 'avatar-opt';
    btn.textContent = a;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(state.selectedAvatar === a));
    btn.addEventListener('click', () => { state.selectedAvatar = a; renderAvatars(); });
    grid.appendChild(btn);
  }
}

function enterApp() {
  $('profileChip').hidden = false;
  $('profileAvatar').textContent = state.user.avatar;
  $('profileName').textContent = state.user.nickname;
  connectSocket();
  const params = new URLSearchParams(location.search);
  const roomParam = (params.get('room') || '').replace(/\D/g, '').slice(0, 6);
  if (roomParam.length === 6) {
    $('inputCode').value = roomParam;
    showScreen('Join');
  } else {
    showScreen('Home');
  }
}

async function boot() {
  document.body.classList.toggle('reduced-motion', state.reducedMotion);
  $('btnMute').textContent = state.muted ? '🔇' : '🔊';
  try {
    const data = await api('api/categories');
    state.categories = data.categories;
    state.avatars = data.avatars;
    state.selectedAvatar = data.avatars[0];
    fillSelects();
    renderAvatars();
    const saved = loadSession();
    if (saved && saved.user && saved.token) {
      state.user = saved.user;
      state.token = saved.token;
      enterApp();
    } else {
      showScreen('Onboarding');
    }
  } catch (e) {
    $('splashMsg').textContent = 'Gagal memuat. Cek koneksi lalu coba lagi.';
    $('btnSplashRetry').hidden = false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  $('btnSplashRetry').addEventListener('click', boot);
  $('btnMute').addEventListener('click', () => {
    state.muted = !state.muted;
    localStorage.setItem('qa_muted', state.muted ? '1' : '0');
    $('btnMute').textContent = state.muted ? '🔇' : '🔊';
  });
  $('btnMotion').addEventListener('click', () => {
    state.reducedMotion = !state.reducedMotion;
    localStorage.setItem('qa_reduced', state.reducedMotion ? '1' : '0');
    document.body.classList.toggle('reduced-motion', state.reducedMotion);
  });
  $('btnGuestStart').addEventListener('click', async () => {
    try {
      const data = await api('api/auth/guest', {
        method: 'POST',
        body: JSON.stringify({ nickname: $('inputNickname').value, avatar: state.selectedAvatar })
      });
      state.user = data.user;
      state.token = data.token;
      saveSession();
      enterApp();
    } catch (e) { toast(e.message); }
  });
  document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', () => showScreen('Home')));
  $('btnCreateOpen').addEventListener('click', () => showScreen('Create'));
  $('btnJoinOpen').addEventListener('click', () => showScreen('Join'));
  $('btnSolo').addEventListener('click', () => {
    state.socket.emit('room:create', { settings: { mode: 'solo', categoryId: 'all', difficulty: 'all', questionCount: 10, timerSeconds: 15 } });
  });
  $('btnCreateRoom').addEventListener('click', () => {
    state.socket.emit('room:create', { settings: readSettings('') });
  });
  $('inputCode').addEventListener('input', e => {
    const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
    if (e.target.value.replace(/\D/g, '').length > 6) {
      const match = e.target.value.match(/room=(\d{6})/) || e.target.value.match(/(\d{6})/);
      e.target.value = match ? match[1] : digits;
    } else {
      e.target.value = digits;
    }
  });
  $('btnJoinRoom').addEventListener('click', async () => {
    const code = $('inputCode').value.replace(/\D/g, '').slice(0, 6);
    if (code.length !== 6) return toast('Kode room harus 6 digit.');
    try {
      await api('api/rooms/join', { method: 'POST', body: JSON.stringify({ code }) });
      state.socket.emit('room:join', { code });
    } catch (e) { toast(e.message); }
  });
  $('btnCopyLink').addEventListener('click', async () => {
    const link = `${location.origin}${location.pathname}?room=${state.room.code}`;
    try { await navigator.clipboard.writeText(link); toast('Link undangan disalin.'); }
    catch (e) { toast(link); }
  });
  $('btnReady').addEventListener('click', () => {
    const myPlayer = me();
    state.socket.emit('room:ready', { ready: !(myPlayer && myPlayer.ready) });
  });
  $('btnApplySettings').addEventListener('click', () => {
    state.socket.emit('room:update_settings', { settings: readSettings('2') });
  });
  $('btnStartMatch').addEventListener('click', () => state.socket.emit('match:start'));
  $('btnLeaveRoom').addEventListener('click', () => {
    state.socket.emit('room:leave');
    localStorage.removeItem('qa_room');
    state.room = null;
    showScreen('Home');
  });
  $('btnRematch').addEventListener('click', () => {
    state.socket.emit('match:rematch');
    setTimeout(() => { if (isHost()) state.socket.emit('match:start'); }, 400);
  });
  $('btnResultHome').addEventListener('click', () => {
    state.socket.emit('room:leave');
    localStorage.removeItem('qa_room');
    state.room = null;
    showScreen('Home');
  });
  window.addEventListener('offline', () => { $('connBanner').hidden = false; });
  window.addEventListener('online', () => { $('connBanner').hidden = true; });
  boot();
});
