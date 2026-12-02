'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { scoreAnswer, comboBonus, rankPlayers, shuffle, canTransition } = require('../server/game');
const { validateQuestion } = require('../server/db');

test('skor benar: 100 dasar + bonus kecepatan maks 50', () => {
  const instant = scoreAnswer({ correct: true, elapsedMs: 0, limitMs: 15000, streakBefore: 0 });
  assert.equal(instant.base, 100);
  assert.equal(instant.speed, 50);
  assert.equal(instant.points, 150);
  const half = scoreAnswer({ correct: true, elapsedMs: 7500, limitMs: 15000, streakBefore: 0 });
  assert.equal(half.speed, 25);
  assert.equal(half.points, 125);
  const lastMs = scoreAnswer({ correct: true, elapsedMs: 15000, limitMs: 15000, streakBefore: 0 });
  assert.equal(lastMs.speed, 0);
  assert.equal(lastMs.points, 100);
});

test('skor salah/timeout = 0 dan streak reset', () => {
  const r = scoreAnswer({ correct: false, elapsedMs: 100, limitMs: 15000, streakBefore: 4 });
  assert.equal(r.points, 0);
  assert.equal(r.streakAfter, 0);
});

test('combo milestone hanya sekali di streak 3/5/10', () => {
  assert.equal(comboBonus(3), 50);
  assert.equal(comboBonus(4), 0);
  assert.equal(comboBonus(5), 100);
  assert.equal(comboBonus(10), 200);
  const third = scoreAnswer({ correct: true, elapsedMs: 0, limitMs: 10000, streakBefore: 2 });
  assert.equal(third.combo, 50);
  assert.equal(third.points, 200);
  const fourth = scoreAnswer({ correct: true, elapsedMs: 0, limitMs: 10000, streakBefore: 3 });
  assert.equal(fourth.combo, 0);
});

test('tie-break: skor, jumlah benar, total waktu benar, lalu juara bersama', () => {
  const ranked = rankPlayers([
    { id: 'a', score: 300, correctCount: 2, totalCorrectMs: 4000, joinedAt: 1 },
    { id: 'b', score: 300, correctCount: 3, totalCorrectMs: 9000, joinedAt: 2 },
    { id: 'c', score: 300, correctCount: 3, totalCorrectMs: 5000, joinedAt: 3 },
    { id: 'd', score: 300, correctCount: 3, totalCorrectMs: 5000, joinedAt: 4 },
    { id: 'e', score: 100, correctCount: 1, totalCorrectMs: 1000, joinedAt: 5 }
  ]);
  assert.deepEqual(ranked.map(p => p.id), ['c', 'd', 'b', 'a', 'e']);
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[1].rank, 1); // juara bersama
  assert.equal(ranked[2].rank, 3);
});

test('shuffle tidak mengubah isi dan menghormati RNG', () => {
  const out = shuffle([1, 2, 3, 4], () => 0);
  assert.deepEqual([...out].sort(), [1, 2, 3, 4]);
  assert.deepEqual(out, [2, 3, 4, 1]);
});

test('state machine hanya mengizinkan transisi sah', () => {
  assert.equal(canTransition('LOBBY', 'COUNTDOWN'), true);
  assert.equal(canTransition('QUESTION_OPEN', 'QUESTION_REVEAL'), true);
  assert.equal(canTransition('QUESTION_REVEAL', 'MATCH_FINISHED'), true);
  assert.equal(canTransition('MATCH_FINISHED', 'LOBBY'), true);
  assert.equal(canTransition('LOBBY', 'QUESTION_OPEN'), false);
  assert.equal(canTransition('CLOSED', 'LOBBY'), false);
});

test('validasi soal menolak format rusak', () => {
  const cats = new Set(['math']);
  const ok = { id: 'x1', category_id: 'math', question: '1+1?', options: ['1', '2', '3', '4'], correct_index: 1, difficulty: 'easy' };
  assert.deepEqual(validateQuestion(ok, cats), []);
  assert.ok(validateQuestion({ ...ok, options: ['1', '2', '3'] }, cats).length > 0);
  assert.ok(validateQuestion({ ...ok, options: ['1', '1', '3', '4'] }, cats).length > 0);
  assert.ok(validateQuestion({ ...ok, correct_index: 4 }, cats).length > 0);
  assert.ok(validateQuestion({ ...ok, category_id: 'nope' }, cats).length > 0);
  assert.ok(validateQuestion({ ...ok, question: '  ' }, cats).length > 0);
});
