'use strict';
/**
 * Pure game rules for Quiz Arena (plan §5).
 * Kept free of I/O so the state machine and scoring can be unit-tested.
 */

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

/** Combo milestone bonus: granted once when the streak reaches the milestone. */
function comboBonus(streak) {
  if (streak === 3) return 50;
  if (streak === 5) return 100;
  if (streak === 10) return 200;
  return 0;
}

/**
 * Score one answer.
 * Correct: 100 base + round(50 * remaining/limit) speed bonus + combo milestone.
 * Wrong/timeout: 0 and the streak resets.
 * Returns { points, base, speed, combo, streakAfter } — points never negative.
 */
function scoreAnswer({ correct, elapsedMs, limitMs, streakBefore = 0 }) {
  if (!correct) {
    return { points: 0, base: 0, speed: 0, combo: 0, streakAfter: 0 };
  }
  const base = 100;
  const ratio = limitMs > 0 ? clamp((limitMs - elapsedMs) / limitMs, 0, 1) : 0;
  const speed = Math.round(50 * ratio);
  const streakAfter = streakBefore + 1;
  const combo = comboBonus(streakAfter);
  return { points: base + speed + combo, base, speed, combo, streakAfter };
}

/**
 * Deterministic ranking (plan §5 tie-break):
 * score desc → correct count desc → total correct-answer time asc → joined order.
 * Players still tied after all criteria share a rank (co-champions).
 */
function rankPlayers(players) {
  const sorted = [...players].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.correctCount !== a.correctCount) return b.correctCount - a.correctCount;
    if (a.totalCorrectMs !== b.totalCorrectMs) return a.totalCorrectMs - b.totalCorrectMs;
    return (a.joinedAt || 0) - (b.joinedAt || 0);
  });
  let rank = 0;
  let prevKey = null;
  return sorted.map((p, i) => {
    const key = `${p.score}|${p.correctCount}|${p.totalCorrectMs}`;
    if (key !== prevKey) {
      rank = i + 1;
      prevKey = key;
    }
    return { ...p, rank };
  });
}

/** Fisher–Yates shuffle with injectable RNG for tests. */
function shuffle(arr, rng = Math.random) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const PHASES = ['LOBBY', 'COUNTDOWN', 'QUESTION_OPEN', 'QUESTION_REVEAL', 'MATCH_FINISHED', 'CLOSED'];
const TRANSITIONS = {
  LOBBY: ['COUNTDOWN', 'CLOSED'],
  COUNTDOWN: ['QUESTION_OPEN', 'CLOSED'],
  QUESTION_OPEN: ['QUESTION_REVEAL', 'CLOSED'],
  QUESTION_REVEAL: ['QUESTION_OPEN', 'MATCH_FINISHED', 'CLOSED'],
  MATCH_FINISHED: ['LOBBY', 'CLOSED'],
  CLOSED: []
};

function canTransition(from, to) {
  return (TRANSITIONS[from] || []).includes(to);
}

module.exports = { clamp, comboBonus, scoreAnswer, rankPlayers, shuffle, PHASES, canTransition };
